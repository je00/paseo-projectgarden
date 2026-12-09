"""Standard-library filesystem and process primitives for pgtool."""
from contextlib import contextmanager, ExitStack
import ctypes
import errno
from functools import lru_cache
import os
from pathlib import Path
import shutil
import signal
import stat
import subprocess
import sys
import time

WINDOWS = sys.platform == 'win32'
if WINDOWS:
    from . import oscompat_win as win
else:
    import fcntl
    import resource

    win = None


def is_link(info):
    """Recognize both symlinks and Windows reparse points, including junctions."""
    return (stat.S_ISLNK(info.st_mode)
            or bool(getattr(info, 'st_file_attributes', 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT))


def windows_cpu_counters():
    try:
        return win.system_cpu_counters()
    except (OSError, AttributeError):
        return None


def windows_cpu_count(*, physical=False):
    try:
        return win.cpu_count(physical=physical)
    except (OSError, AttributeError):
        return None


def _open(path, *, lock=False, write=False, at=None):
    if WINDOWS:
        return win.open_file(path, write=write, create=lock and write)
    access = os.O_CREAT | os.O_RDWR if write else os.O_RDONLY
    return os.open(path, access | os.O_NOFOLLOW | os.O_NONBLOCK, 0o600, dir_fd=at)


def open_read(path):
    """Open a file without following the final component or blocking on a FIFO."""
    return _open(path)


def open_lock(path, *, write=True, binary=False):
    """Open a stable lock file without truncating its optional holder metadata."""
    fd = _open(path, lock=True, write=write)
    try:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
            raise OSError(errno.EINVAL, 'Expected a regular lock file without links', path)
        mode = 'r+b' if write else 'rb'
        return os.fdopen(fd, mode, buffering=0) if binary else os.fdopen(fd, mode[:-1], encoding='utf-8')
    except BaseException:
        os.close(fd)
        raise


def lock_file(file, *, shared=False, blocking=True):
    """Acquire a lock until the open file is closed. Unavailable try-locks raise BlockingIOError."""
    if WINDOWS:
        win.lock_file(file, shared=shared, blocking=blocking)
    else:
        mode = fcntl.LOCK_SH if shared else fcntl.LOCK_EX
        fcntl.flock(file, mode if blocking else mode | fcntl.LOCK_NB)


def write_at_start(file, data):
    """Publish one fixed-width record on an unbuffered, exclusively locked file."""
    file.seek(0)
    if file.write(data) != len(data):
        raise OSError(errno.EIO, 'Incomplete lock metadata write')


class Directory:
    """A pinned directory, with operations on one child name at a time."""

    def __init__(self, path, fd=None):
        self.path, self.fd = path, fd

    def _location(self, name):
        if (name in ('', '.', '..') or '/' in name or '\0' in name
                or WINDOWS and ('\\' in name or ':' in name or name.endswith(('.', ' ')))):
            raise OSError(errno.EINVAL, 'Invalid path component', name)
        return (self.path / name, {}) if WINDOWS else (name, {'dir_fd': self.fd})

    @contextmanager
    def child(self, name, *, create=False):
        target, options = self._location(name)
        if create:
            try:
                os.mkdir(target, mode=0o700, **options)
            except FileExistsError:
                pass
        with _directory(self.path / name, target, **options) as folder:
            yield folder

    def lstat(self, name):
        target, options = self._location(name)
        return os.stat(target, follow_symlinks=False, **options)

    def open_read(self, name):
        target, _ = self._location(name)
        return _open(target, at=self.fd)

    def rename_into(self, source, name):
        target, _ = self._location(name)
        if WINDOWS:
            _retry_windows(lambda: os.rename(source, target))
        else:
            os.rename(source, target, dst_dir_fd=self.fd)

    def unlink(self, name):
        target, options = self._location(name)
        _retry_windows(lambda: os.unlink(target, **options))


@contextmanager
def _directory(path, target, **options):
    if WINDOWS:
        with win.directory_handle(target):
            yield Directory(path)
    else:
        fd = os.open(target, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, **options)
        try:
            yield Directory(path, fd)
        finally:
            os.close(fd)


@contextmanager
def open_directory(root, parts=(), *, create=False):
    """Pin the root and each relative directory until the operation completes."""
    root = Path(root).absolute()
    with ExitStack() as stack:
        folder = stack.enter_context(_directory(root, root))
        for part in parts:
            folder = stack.enter_context(folder.child(part, create=create))
        yield folder


@contextmanager
def directory_lock(path):
    """Serialize toolchain changes without adding a file to the managed directory."""
    if WINDOWS:
        with win.path_mutex(os.path.normcase(os.path.abspath(path))):
            # Validate the root while holding the mutex, then allow its removal.
            with open_directory(path):
                pass
            yield
        return
    while True:
        with open_directory(path) as folder:
            lock_file(folder.fd)
            try:
                same = os.path.samestat(os.fstat(folder.fd), os.lstat(path))
            except FileNotFoundError:
                same = False
            if same:
                yield
                return


def walk(folder, *, onerror=None, parts=()):
    """Walk top-down with a pinned folder. Editing dirs in place prunes descent."""
    try:
        with os.scandir(folder.path if WINDOWS else folder.fd) as entries:
            dirs, names = [], []
            for entry in entries:
                if entry.is_dir(follow_symlinks=False) and not (WINDOWS and is_link(entry.stat(follow_symlinks=False))):
                    dirs.append(entry.name)
                else:
                    names.append(entry.name)
    except OSError as error:
        if onerror is None:
            raise
        onerror(error)
        return
    yield parts, dirs, names, folder
    for name in dirs:
        try:
            with folder.child(name) as child:
                yield from walk(child, onerror=onerror, parts=(*parts, name))
        except OSError as error:
            if onerror is None:
                raise
            onerror(error)


def _retry_windows(operation):
    """Retry brief Windows sharing violations while an existing reader closes."""
    for delay in (0.025, 0.05, 0.1, 0.2, 0.4):
        try:
            return operation()
        except OSError as error:
            if not WINDOWS or getattr(error, 'winerror', None) not in (5, 32, 33):
                raise
            time.sleep(delay)  # wait: Windows gives no notification when a sharing conflict clears
    return operation()


def replace(source, destination):
    """Publish an already closed staging file atomically."""
    try:
        _retry_windows(lambda: os.replace(source, destination))
    except OSError as error:
        if not WINDOWS or getattr(error, 'winerror', None) != 5:
            raise
        with win.writable(destination) as changed:
            if not changed:
                raise error
            _retry_windows(lambda: os.replace(source, destination))


def remove_tree(path, *, ignore_errors=False):
    """Remove an owned tree, retrying busy or read-only entries on Windows."""
    if not WINDOWS:
        shutil.rmtree(path, ignore_errors=ignore_errors)
        return

    def retry(operation, entry, exc):
        if operation not in (os.rmdir, os.unlink) or not isinstance(exc[1], PermissionError):
            raise exc[1]
        try:
            with win.writable(entry):
                _retry_windows(lambda: operation(entry))
        except FileNotFoundError:
            pass

    try:
        shutil.rmtree(path, onerror=retry)
    except OSError:
        if not ignore_errors:
            raise


def stop_signals(*, keyboard=False):
    names = ('SIGTERM', 'SIGHUP', 'SIGINT', 'SIGBREAK') if keyboard else ('SIGTERM', 'SIGHUP')
    return tuple(value for name in names if (value := getattr(signal, name, None)) is not None)


def spawn_detached(command, *, lock_fd, **options):
    """Launch an independent worker. POSIX can transfer the already locked descriptor."""
    if WINDOWS:
        options['creationflags'] = subprocess.DETACHED_PROCESS | subprocess.CREATE_NEW_PROCESS_GROUP
    else:
        options.update(start_new_session=True, pass_fds=(lock_fd,))
    return subprocess.Popen(command, **options)


def _ps(*args):
    try:
        return subprocess.run(['ps', *args], capture_output=True, text=True, errors='replace',
                              timeout=5).stdout.splitlines()
    except (OSError, subprocess.SubprocessError):
        return []


@lru_cache(maxsize=1)
def _darwin_pidinfo():
    info = ctypes.CDLL('/usr/lib/libproc.dylib').proc_pidinfo
    info.argtypes = (ctypes.c_int, ctypes.c_int, ctypes.c_uint64, ctypes.c_void_p, ctypes.c_int)
    info.restype = ctypes.c_int
    return info


def _darwin_parent(pid):
    # PROC_PIDT_SHORTBSDINFO stores pbsi_ppid as its second uint32_t.
    info = (ctypes.c_uint32 * 16)()
    if _darwin_pidinfo()(pid, 13, 0, ctypes.byref(info), ctypes.sizeof(info)) != ctypes.sizeof(info):
        raise ProcessLookupError(pid)
    return info[1]


def _linux_parent(pid):
    # The name inside the parentheses may itself contain parentheses.
    data = Path('/proc', str(pid), 'stat').read_bytes()
    fields = data.rpartition(b')')[2].split()
    if len(fields) < 2:
        raise ProcessLookupError(pid)
    return int(fields[1])


def _walk_parents(parent):
    result = set()
    pid = os.getppid()
    while pid > 0 and pid not in result:
        result.add(pid)
        pid = parent(pid) if pid != 1 else 0
    return result


def ancestors():
    if WINDOWS:
        try:
            rows = win.processes()
        except OSError:
            return {os.getppid()}
        return _walk_parents(lambda pid: rows.get(pid, (0, ''))[0])
    try:
        if sys.platform == 'darwin':
            return _walk_parents(_darwin_parent)
        if sys.platform.startswith('linux'):
            return _walk_parents(_linux_parent)
    except (OSError, AttributeError, ValueError):
        pass
    parents = dict(tuple(map(int, row.split())) for row in _ps('-ax', '-o', 'pid=,ppid=') if row.strip())
    return _walk_parents(lambda pid: parents.get(pid, 0))


def session_id():
    return None if WINDOWS else os.getsid(0)


def process_commands():
    if WINDOWS:
        try:
            return {pid: name for pid, (_, name) in win.processes().items()}
        except OSError:
            return {}
    commands = {}
    for row in _ps('-ww', '-ax', '-o', 'pid=,command='):
        pid, _, command = row.strip().partition(' ')
        if pid.isdigit():
            commands[int(pid)] = command.strip()
    return commands


def _child_cpu():
    used = resource.getrusage(resource.RUSAGE_CHILDREN)
    return used.ru_utime, used.ru_stime


class PosixProcess:
    def __init__(self, command, **options):
        self.before = _child_cpu()
        self.process = subprocess.Popen(command, start_new_session=True, **options)
        self.args, self.pid = self.process.args, self.process.pid

    def poll(self):
        return self.process.poll()

    def wait(self, timeout=None):
        return self.process.wait(timeout)

    def cpu_times(self):
        # rusage includes reaped descendants that their parents waited for.
        return tuple(end - start for start, end in zip(self.before, _child_cpu()))

    def terminate(self, signum):
        try:
            os.killpg(self.pid, signum)
        except ProcessLookupError:
            return False
        return True

    def alive(self):
        if not self.terminate(0):
            return False
        # An uncollected zombie in a container's init process can no longer run.
        states = [fields[1] for row in _ps('-ax', '-o', 'pgid=,stat=')
                  if len(fields := row.split()) == 2 and fields[0] == str(self.pid)]
        return not states or any(not state.startswith('Z') for state in states)

    def close(self):
        if self.poll() is None:
            self.terminate(signal.SIGKILL)
        self.process.__exit__(None, None, None)


class ProcessTree:
    """A root process and its group or job, with CPU times in user/kernel seconds."""

    def __init__(self, backend):
        self._backend = backend
        self.args, self.pid = backend.args, backend.pid

    def wait(self, timeout=None):
        return self._backend.wait(timeout)

    def poll(self):
        return self._backend.poll()

    def alive(self):
        return self._backend.alive()

    def cpu_times(self):
        return self._backend.cpu_times()

    def terminate(self, signum=None, *, force=False):
        if WINDOWS:
            self._backend.terminate()
        else:
            self._backend.terminate(signal.SIGKILL if force else signum or signal.SIGTERM)


@contextmanager
def process_tree(command, **options):
    """Contain descendants from startup, terminating and reaping them on failure."""
    backend = (win.Job if WINDOWS else PosixProcess)(command, **options)
    tree = ProcessTree(backend)
    try:
        yield tree
    except BaseException:
        tree.terminate(force=True)
        tree.wait()
        raise
    finally:
        backend.close()
