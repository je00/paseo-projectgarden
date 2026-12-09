"""Win32 bindings used by oscompat. The DLL and Windows-only modules load on demand."""
from contextlib import contextmanager, ExitStack
import ctypes as C
from ctypes import wintypes as W
import errno
from functools import lru_cache
import hashlib
import os
import stat
import struct
import subprocess
import time


DWORD = C.c_uint32
HANDLE = W.HANDLE
PTR = C.c_void_p
INVALID_HANDLE = C.c_void_p(-1).value
SHARE_READ, SHARE_WRITE, SHARE_DELETE = 1, 2, 4
READ_ATTRIBUTES, WRITE_ATTRIBUTES = 0x80, 0x100
LIST_DIRECTORY = 1
GENERIC_READ, GENERIC_WRITE = 0x80000000, 0x40000000
OPEN_EXISTING, OPEN_ALWAYS = 3, 4
OPEN_REPARSE_POINT = 0x00200000
BACKUP_SEMANTICS = 0x02000000
FILE_ATTRIBUTE_DIRECTORY = 0x10
WAIT_OBJECT_0, WAIT_ABANDONED, WAIT_TIMEOUT, INFINITE = 0, 0x80, 258, 0xffffffff
CREATE_SUSPENDED = 4
JOB_BASIC_ACCOUNTING = 1
JOB_EXTENDED_LIMITS = 9
JOB_KILL_ON_CLOSE = 0x2000
TICKS_PER_SECOND = 10_000_000


@lru_cache(maxsize=1)
def kernel32():
    return C.WinDLL('kernel32', use_last_error=True)


@lru_cache(maxsize=None)
def api(name, result, *args):
    function = getattr(kernel32(), name)
    function.argtypes, function.restype = args, result
    return function


def last_error():
    return C.WinError(C.get_last_error())


def _check(result):
    if not result:
        raise last_error()
    return result


def close_handle(handle):
    api('CloseHandle', W.BOOL, HANDLE)(handle)


def _system_times():
    idle, kernel, user = (W.FILETIME() for _ in range(3))
    read = api('GetSystemTimes', W.BOOL, *([C.POINTER(W.FILETIME)] * 3))
    _check(read(C.byref(idle), C.byref(kernel), C.byref(user)))
    idle_ticks, kernel_ticks, user_ticks = (v.dwHighDateTime << 32 | v.dwLowDateTime for v in (idle, kernel, user))
    # Windows includes idle ticks in kernel time.
    return user_ticks, kernel_ticks - idle_ticks


def _processor_info(relationship):
    size = DWORD()
    query = api('GetLogicalProcessorInformationEx', W.BOOL, DWORD, PTR, C.POINTER(DWORD))
    query(relationship, None, C.byref(size))  # The first call asks for the buffer size.
    if not size.value:
        return b''
    data = C.create_string_buffer(size.value)
    _check(query(relationship, data, C.byref(size)))
    return data.raw[:size.value]


class ProcessorGroupInfo(C.Structure):
    _fields_ = [('maximum', C.c_ubyte), ('active', C.c_ubyte), ('reserved', C.c_ubyte * 38), ('mask', C.c_size_t)]


class GroupAffinity(C.Structure):
    _fields_ = [('mask', C.c_size_t), ('group', W.WORD), ('reserved', W.WORD * 3)]


def _group_times():
    data = _processor_info(4)  # RelationGroup
    header = struct.Struct('<IIHH20x')  # relationship, length, max groups, active groups, reserved
    if len(data) < header.size:
        return None
    _, size, _, count = header.unpack_from(data)
    width = C.sizeof(ProcessorGroupInfo)
    if not count or not header.size + width * count <= size <= len(data):
        return None
    thread = api('GetCurrentThread', HANDLE)()
    set_group = api('SetThreadGroupAffinity', W.BOOL, HANDLE, C.POINTER(GroupAffinity), C.POINTER(GroupAffinity))
    user = kernel = 0
    for index in range(count):
        info = ProcessorGroupInfo.from_buffer_copy(data, header.size + width * index)
        affinity = GroupAffinity(mask=info.mask, group=index)
        _check(set_group(thread, C.byref(affinity), None))
        group_user, group_kernel = _system_times()
        user += group_user
        kernel += group_kernel
    return user, kernel


def system_cpu_counters():
    groups = api('GetActiveProcessorGroupCount', W.WORD)()
    if groups > 1 and (cpu_count() or 0) > 64:
        from concurrent.futures import ThreadPoolExecutor

        # GetSystemTimes sees only the calling thread's primary group on these hosts.
        # Change affinity on a short-lived sampler, leaving the runner thread alone.
        with ThreadPoolExecutor(max_workers=1) as sampler:
            ticks = sampler.submit(_group_times).result()
    else:
        ticks = _system_times()
    return (ticks, 2 ** 64, TICKS_PER_SECOND) if ticks is not None else None


def cpu_count(*, physical=False):
    if not physical:
        return api('GetActiveProcessorCount', DWORD, W.WORD)(0xffff) or None  # ALL_PROCESSOR_GROUPS
    records = _processor_info(0)  # RelationProcessorCore
    offset = count = 0
    while offset + 8 <= len(records):
        _, length = struct.unpack_from('<II', records, offset)
        if length < 8 or offset + length > len(records):
            return None
        offset += length
        count += 1
    return count if count and offset == len(records) else None


class FileInfo(C.Structure):
    _fields_ = [('attributes', DWORD), ('times', DWORD * 6), ('volume', DWORD),
                ('size', DWORD * 2), ('links', DWORD), ('index', DWORD * 2)]


class BasicFileInfo(C.Structure):
    _fields_ = [('times', C.c_int64 * 4), ('attributes', DWORD)]


def _open_handle(path, access, share, disposition=OPEN_EXISTING):
    # OPEN_REPARSE_POINT applies to the final component. Callers pin each parent
    # during operations below a managed root.
    flags = OPEN_REPARSE_POINT | BACKUP_SEMANTICS
    handle = api('CreateFileW', HANDLE, W.LPCWSTR, DWORD, DWORD, PTR, DWORD, DWORD, HANDLE)(
        os.fsdecode(path), access, share, None, disposition, flags, None)
    if handle == INVALID_HANDLE:
        raise last_error()
    return handle


def _info(handle):
    info = FileInfo()
    _check(api('GetFileInformationByHandle', W.BOOL, HANDLE, PTR)(handle, C.byref(info)))
    return info


def _require_type(handle, path, *, directory=False):
    info = _info(handle)
    if info.attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT:
        raise OSError(errno.ELOOP, 'Reparse point in managed path', path)
    if bool(info.attributes & FILE_ATTRIBUTE_DIRECTORY) != directory:
        cls, code = (NotADirectoryError, errno.ENOTDIR) if directory else (IsADirectoryError, errno.EISDIR)
        raise cls(code, os.strerror(code), path)


@contextmanager
def directory_handle(path):
    # Holding the handle without share-delete pins this name while a child is opened.
    handle = _open_handle(path, READ_ATTRIBUTES | LIST_DIRECTORY, SHARE_READ)
    try:
        _require_type(handle, path, directory=True)
        yield
    finally:
        close_handle(handle)


def open_file(path, *, write=False, create=False):
    import msvcrt

    access = GENERIC_READ | GENERIC_WRITE if write else GENERIC_READ
    disposition = OPEN_ALWAYS if create else OPEN_EXISTING
    handle = _open_handle(path, access, SHARE_READ | SHARE_WRITE, disposition)
    try:
        _require_type(handle, path)
        flags = os.O_BINARY | os.O_NOINHERIT | (os.O_RDWR if write else os.O_RDONLY)
        return msvcrt.open_osfhandle(handle, flags)
    except BaseException:
        close_handle(handle)
        raise


@contextmanager
def writable(path):
    """Clear read-only on an owned entry, restoring it on the same handle on failure."""
    try:
        handle = _open_handle(path, READ_ATTRIBUTES | WRITE_ATTRIBUTES, SHARE_READ | SHARE_WRITE | SHARE_DELETE)
    except FileNotFoundError:
        yield False
        return
    try:
        info = _info(handle)
        attrs = info.attributes
        if (attrs & stat.FILE_ATTRIBUTE_REPARSE_POINT or not attrs & stat.FILE_ATTRIBUTE_READONLY
                or not attrs & FILE_ATTRIBUTE_DIRECTORY and info.links != 1):
            yield False
            return
        _set_attrs(handle, attrs & ~stat.FILE_ATTRIBUTE_READONLY)
        try:
            yield True
        except BaseException:
            _set_attrs(handle, attrs)
            raise
    finally:
        close_handle(handle)


def _set_attrs(handle, attrs):
    info = BasicFileInfo()
    info.attributes = attrs or stat.FILE_ATTRIBUTE_NORMAL
    _check(api('SetFileInformationByHandle', W.BOOL, HANDLE, DWORD, PTR, DWORD)(
        handle, 0, C.byref(info), C.sizeof(info)))  # FileBasicInfo


class Overlapped(C.Structure):
    _fields_ = [('Internal', C.c_size_t), ('InternalHigh', C.c_size_t),
                ('Offset', DWORD), ('OffsetHigh', DWORD), ('hEvent', HANDLE)]


def file_handle(fd):
    import msvcrt

    return msvcrt.get_osfhandle(fd if isinstance(fd, int) else fd.fileno())


def lock_file(file, *, shared, blocking):
    offset = Overlapped()
    # Win32 locks the bytes themselves. Use a byte far beyond any holder record
    # so status commands can still read the metadata during an exclusive lock.
    offset.OffsetHigh = 1
    flags = (0 if shared else 2) | (0 if blocking else 1)
    if not api('LockFileEx', W.BOOL, HANDLE, DWORD, DWORD, DWORD, DWORD, PTR)(
            file_handle(file), flags, 0, 1, 0, C.byref(offset)):
        error = last_error()
        if error.winerror == 33:
            raise BlockingIOError(errno.EAGAIN, error.strerror) from error
        raise error


@contextmanager
def path_mutex(path):
    name = 'Global\\ProjectGarden.Toolchain.' + hashlib.sha256(os.fsencode(path)).hexdigest()
    mutex = _check(api('CreateMutexW', HANDLE, PTR, W.BOOL, W.LPCWSTR)(None, False, name))
    try:
        result = api('WaitForSingleObject', DWORD, HANDLE, DWORD)(mutex, INFINITE)
        if result not in (WAIT_OBJECT_0, WAIT_ABANDONED):
            raise last_error()
        try:
            yield
        finally:
            _check(api('ReleaseMutex', W.BOOL, HANDLE)(mutex))
    finally:
        close_handle(mutex)


class JobBasicLimits(C.Structure):
    _fields_ = [('process_time', C.c_int64), ('job_time', C.c_int64), ('flags', DWORD),
                ('min_working_set', C.c_size_t), ('max_working_set', C.c_size_t),
                ('active_processes', DWORD), ('affinity', C.c_size_t), ('priority', DWORD), ('scheduling', DWORD)]


class JobExtendedLimits(C.Structure):
    _fields_ = [('basic', JobBasicLimits), ('io', C.c_uint64 * 6), ('memory', C.c_size_t * 4)]


class JobAccounting(C.Structure):
    _fields_ = [('user', C.c_int64), ('kernel', C.c_int64), ('period', C.c_int64 * 2),
                ('faults', DWORD), ('processes', DWORD), ('active', DWORD), ('terminated', DWORD)]


def _std_handle(native, stack, redirects, index, target):
    if target == subprocess.STDOUT and index == 2:
        return redirects[1]
    if target is None:
        streams = (native.STD_INPUT_HANDLE, native.STD_OUTPUT_HANDLE, native.STD_ERROR_HANDLE)
        handle = native.GetStdHandle(streams[index])
    elif target == subprocess.DEVNULL:
        handle = None
    elif target == subprocess.PIPE:
        raise ValueError('Process tree redirects require an existing file or descriptor')
    else:
        handle = file_handle(target)
    if not handle or handle == INVALID_HANDLE:
        mode = 'rb' if index == 0 else 'wb'
        handle = file_handle(stack.enter_context(open(os.devnull, mode)))
    current = native.GetCurrentProcess()
    duplicate = native.DuplicateHandle(current, handle, current, 0, True, native.DUPLICATE_SAME_ACCESS)
    stack.callback(close_handle, duplicate)
    return duplicate


def _command_line(command, shell):
    args = command if isinstance(command, str) else (
        subprocess.list2cmdline([os.fsdecode(command)]) if isinstance(command, (bytes, os.PathLike))
        else subprocess.list2cmdline(command))
    if not shell:
        return None, args
    exe = os.environ.get('ComSpec') or os.path.join(os.environ.get('SystemRoot', ''), 'System32', 'cmd.exe')
    if not os.path.isabs(exe):
        raise FileNotFoundError(errno.ENOENT, 'Cannot locate an absolute path to cmd.exe', exe)
    return exe, f'"{exe}" /c "{args}"'


class Job:
    """Start a process suspended so every descendant is accounted for and can be terminated."""

    def __init__(self, command, *, cwd=None, env=None, shell=False, stdin=None, stdout=None, stderr=None):
        import _winapi

        self.args = command
        self.native = _winapi
        exe, args = _command_line(command, shell)
        with ExitStack() as handles:
            self.job = _check(api('CreateJobObjectW', HANDLE, PTR, W.LPCWSTR)(None, None))
            handles.callback(close_handle, self.job)
            limits = JobExtendedLimits()
            limits.basic.flags = JOB_KILL_ON_CLOSE
            _check(api('SetInformationJobObject', W.BOOL, HANDLE, DWORD, PTR, DWORD)(
                self.job, JOB_EXTENDED_LIMITS, C.byref(limits), C.sizeof(limits)))
            with ExitStack() as passed:
                redirects = []
                for i, target in enumerate((stdin, stdout, stderr)):
                    redirects.append(_std_handle(_winapi, passed, redirects, i, target))
                startup = subprocess.STARTUPINFO(dwFlags=subprocess.STARTF_USESTDHANDLES,
                                                 hStdInput=redirects[0], hStdOutput=redirects[1], hStdError=redirects[2],
                                                 lpAttributeList={'handle_list': list(dict.fromkeys(redirects))})
                self.process, thread, self.pid, _ = _winapi.CreateProcess(
                    exe, args, None, None, True, CREATE_SUSPENDED | subprocess.CREATE_NEW_PROCESS_GROUP,
                    env, os.fsdecode(cwd) if cwd is not None else None, startup)
                handles.callback(close_handle, self.process)
                passed.callback(close_handle, thread)
                try:
                    _check(api('AssignProcessToJobObject', W.BOOL, HANDLE, HANDLE)(self.job, self.process))
                    if api('ResumeThread', DWORD, HANDLE)(thread) == INFINITE:
                        raise last_error()
                except BaseException:
                    if self.poll() is None:
                        _winapi.TerminateProcess(self.process, 1)
                        self.wait()
                    raise
            handles.pop_all()

    def _accounting(self):
        info = JobAccounting()
        _check(api('QueryInformationJobObject', W.BOOL, HANDLE, DWORD, PTR, DWORD, PTR)(
            self.job, JOB_BASIC_ACCOUNTING, C.byref(info), C.sizeof(info), None))
        return info

    def cpu_times(self):
        info = self._accounting()
        return info.user / TICKS_PER_SECOND, info.kernel / TICKS_PER_SECOND

    def alive(self):
        return bool(self._accounting().active)

    def poll(self):
        try:
            return self.wait(0)
        except subprocess.TimeoutExpired:
            return None

    def wait(self, timeout=None):
        deadline = time.monotonic() + timeout if timeout is not None else None
        while True:
            # A bounded native wait lets Python dispatch console signals.
            remaining = min(0.1, deadline - time.monotonic()) if deadline is not None else 0.1
            result = self.native.WaitForSingleObject(self.process, max(0, int(remaining * 1000 + 0.999)))
            if result != WAIT_TIMEOUT:
                return self.native.GetExitCodeProcess(self.process)
            if deadline is not None and time.monotonic() >= deadline:
                raise subprocess.TimeoutExpired(self.args, timeout)

    def terminate(self):
        _check(api('TerminateJobObject', W.BOOL, HANDLE, DWORD)(self.job, 1))

    def close(self):
        try:
            # Closing the one job handle terminates all remaining members.
            close_handle(self.job)
            self.wait()
        finally:
            close_handle(self.process)


class ProcessEntry(C.Structure):
    _fields_ = [('size', DWORD), ('usage', DWORD), ('pid', DWORD), ('heap', C.c_size_t),
                ('module', DWORD), ('threads', DWORD), ('parent', DWORD), ('priority', C.c_int32),
                ('flags', DWORD), ('executable', W.WCHAR * 260)]


def processes():
    """Snapshot PID, parent PID and executable name for each accessible process."""
    snapshot = api('CreateToolhelp32Snapshot', HANDLE, DWORD, DWORD)(2, 0)  # TH32CS_SNAPPROCESS
    if snapshot == INVALID_HANDLE:
        raise last_error()
    try:
        entry = ProcessEntry()
        entry.size = C.sizeof(entry)
        first = api('Process32FirstW', W.BOOL, HANDLE, PTR)
        next_entry = api('Process32NextW', W.BOOL, HANDLE, PTR)
        rows = {}
        if first(snapshot, C.byref(entry)):
            while True:
                rows[entry.pid] = (entry.parent, entry.executable)
                if not next_entry(snapshot, C.byref(entry)):
                    break
        error = last_error()
        if error.winerror != 18:  # ERROR_NO_MORE_FILES
            raise error
        return rows
    finally:
        close_handle(snapshot)
