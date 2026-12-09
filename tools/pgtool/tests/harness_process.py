"""在已导入 pgtool 的测试进程里启动一条隔离的 Python 命令。"""
from contextlib import suppress
import gc
import locale
import os
import selectors
import signal
import subprocess
import sys
import time
from types import ModuleType


def _python_exit(cmd):
    """执行 -m pgtool 或 -c，按解释器规则处理退出码和未捕获异常。"""
    try:
        if cmd[1] == '-m':
            from pgtool import cli, __file__ as package
            sys.argv = [os.path.join(os.path.dirname(package), '__main__.py'), *cmd[3:]]
            cli.main()
        else:
            sys.argv = ['-c', *cmd[3:]]
            main = sys.modules['__main__'] = ModuleType('__main__')
            exec(compile(cmd[2], '<string>', 'exec'), vars(main))
    except SystemExit as exc:
        if exc.code is None:
            return 0
        if isinstance(exc.code, int):
            return exc.code & 255 if -sys.maxsize - 1 <= exc.code <= sys.maxsize else 255
        print(exc.code, file=sys.stderr)
        return 1
    except BaseException as exc:
        exc.__traceback__ = exc.__traceback__.tb_next  # 略过测试工具自己的栈帧
        sys.excepthook(type(exc), exc, exc.__traceback__)
        return -signal.SIGINT if isinstance(exc, KeyboardInterrupt) else 1
    return 0


def _fork_child(cmd, cwd, env, stdio, fds, reset_git_cache):
    code = 1
    try:
        gc.freeze()  # 父进程遗留的对象不能在子进程里回收并关闭已复用的文件描述符
        os.setsid()
        for sig in (signal.SIGTERM, signal.SIGHUP):
            signal.signal(sig, signal.SIG_DFL)
        signal.signal(signal.SIGINT, signal.default_int_handler)
        for dest, fd in enumerate(stdio):
            os.dup2(fd, dest)
        for fd in fds:
            os.close(fd)
        original = (sys.__stdin__, sys.__stdout__, sys.__stderr__)  # 持有旧流直到 os._exit
        sys.stdin, sys.stdout, sys.stderr = streams = [
            os.fdopen(fd, 'r' if fd == 0 else 'w', closefd=False, encoding=stream.encoding,
                      errors=stream.errors, buffering=1 if fd == 2 else -1)
            for fd, stream in enumerate(original)]
        sys.__stdin__, sys.__stdout__, sys.__stderr__ = streams
        os.environ.clear()
        os.environ.update(env)
        os.chdir(cwd)
        sys.path[:0] = [os.getcwd() if cmd[1] == '-m' else '', *env.get('PYTHONPATH', '').split(os.pathsep)]
        if reset_git_cache:
            from pgtool import planstore
            planstore._git_local_variables.cache_clear()
        code = _python_exit(cmd)
    except BaseException:
        sys.excepthook(*sys.exc_info())
    finally:
        try:
            sys.stdout.flush()
            sys.stderr.flush()
        except Exception:
            code = 120
        finally:
            if code == -signal.SIGINT:
                signal.signal(signal.SIGINT, signal.SIG_DFL)
                os.kill(os.getpid(), signal.SIGINT)
            os._exit(code)  # 子进程不能跑测试进程的 atexit


def fork_python(cmd, cwd, input, env, timeout, *, reset_git_cache=False):
    """同时收标准输出、标准错误和发送输入，沿用真进程的时限和返回值。"""
    encoding = 'utf-8' if sys.flags.utf8_mode else locale.getpreferredencoding(False)
    data = memoryview(input.encode(encoding)) if input is not None else None
    fds = set()
    out, err = bytearray(), bytearray()
    end = time.monotonic() + timeout

    def pipe():
        ends = os.pipe()
        fds.update(ends)
        return ends

    def remaining():
        left = end - time.monotonic()
        if left <= 0:
            raise subprocess.TimeoutExpired(cmd, timeout, bytes(out), bytes(err))
        return left

    try:
        read_out, write_out = pipe()
        read_err, write_err = pipe()
        if data is not None:
            read_in, write_in = pipe()
        else:
            read_in, write_in = os.open(os.devnull, os.O_RDONLY), None
            fds.add(read_in)
        pid = os.fork()
        if pid == 0:
            _fork_child(cmd, cwd, env, (read_in, write_out, write_err), fds, reset_git_cache)
        try:
            for fd in (read_in, write_out, write_err):
                os.close(fd)
                fds.remove(fd)
            with selectors.DefaultSelector() as sel:
                sel.register(read_out, selectors.EVENT_READ, out)
                sel.register(read_err, selectors.EVENT_READ, err)
                if write_in is not None:
                    os.set_blocking(write_in, False)
                    sel.register(write_in, selectors.EVENT_WRITE)
                while sel.get_map():
                    for key, _ in sel.select(remaining()):
                        if key.fd == write_in:
                            try:
                                data = data[os.write(key.fd, data[:65536]):]
                            except BrokenPipeError:
                                data = None
                            except BlockingIOError:
                                continue
                            if data:
                                continue
                        else:
                            chunk = os.read(key.fd, 65536)
                            if chunk:
                                key.data.extend(chunk)
                                continue
                        sel.unregister(key.fd)
                        os.close(key.fd)
                        fds.remove(key.fd)
            while not (waited := os.waitpid(pid, os.WNOHANG))[0]:
                time.sleep(min(0.002, remaining()))  # wait: 子进程可以先关闭输出，再退出
        except BaseException:
            try:
                os.killpg(pid, signal.SIGKILL)
            except ProcessLookupError:  # 子进程可能还没执行 setsid()
                with suppress(ProcessLookupError):
                    os.kill(pid, signal.SIGKILL)
                with suppress(ProcessLookupError):
                    os.killpg(pid, signal.SIGKILL)
            os.waitpid(pid, 0)
            raise
    finally:
        for fd in fds:
            os.close(fd)
    output = [buf.decode(encoding).replace('\r\n', '\n').replace('\r', '\n') for buf in (out, err)]
    return os.waitstatus_to_exitcode(waited[1]), *output
