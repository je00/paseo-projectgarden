# -*- coding: utf-8 -*-
"""测试用的临时项目：假的 HOME、一个裸仓库当远端、一份检出当项目根。pg 都在子进程里跑（源码，PYTHONPATH），
不碰本机的项目列表、launchd 和钩子。launchctl 换成什么都不做的替身。
不调真的代理命令：init() 写 agents: []；替身目录里另放一个假 claude，一调就记下、报错，close() 时报出来（allow_stub 认了的不报）。
要测代理那段的，fake_claude(会话) 换成吐给定会话的假命令。

- pg()、py() 默认从已导入 pgtool 的测试进程 fork，每条命令有独立目录、环境和标准流。测解释器启动或真进程用 real='理由'。
- Project() 拷本测试进程的模板；未动过的临时项目复用已接入的计划，再写各测试需要的样例。
- 内容相同的替身和 Git 钩子共用只读脚本；改脚本用 write() 或 stub_script()。
- init_layout() 默认跳过装钩子。需要真实 Git 钩子的测试用 hooks=True，或按需单独跑 pg hooks。

不留进程和目录（测试正常结束、失败、Ctrl-C、超时被杀都一样）：
- 临时目录叫 pgtest-<测试进程号>-<随机>。close() 收项目进程和目录；close_all() 同时删模板。
- 后台进程用 Project.spawn 起，自成一个进程组，close() 整组收。
  pg 命令（run）也各自成组，超时、被中断时整组收。
- 测试没收的项目，进程退出时（atexit）收；SIGTERM、SIGHUP 当成 Ctrl-C，好让 atexit 跑。
- SIGKILL 后由下一趟清理：导入本模块时收旧 pgtest- 目录和仍在用它的进程（sweep）。
- scripts/tests.py 跑完调 close_all()、leftovers() 核一遍，没收的、留下的算没过。"""
import atexit
from contextlib import suppress
import errno
from functools import lru_cache
import hashlib
import importlib
import json
import os
from pathlib import Path
import pkgutil
import pwd
import re
import shlex
import shutil
import signal
import stat
import subprocess
import sys
import tempfile
import threading
import time

# Test helpers invoked in-process use the same language as Project commands.
os.environ.setdefault('PG_LANG', 'zh')

SRC = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'src'))
# Nested projects change HOME. An isolated suite can pin the shared cache to its temporary home.
CACHE = Path(os.environ.get('PGTOOL_TEST_CACHE') or
             Path(pwd.getpwuid(os.geteuid()).pw_dir, '.cache', 'projectgarden'))
PYCACHE = str(CACHE / 'tests-pycache')
SCRIPTS = CACHE / 'tests-scripts'
COMMAND_TIMEOUT = 120


@lru_cache(maxsize=1)
def _git_dir():
    """macOS 的 /usr/bin/git 是转发壳；每个测试进程只找一次实际的 git。"""
    if sys.platform != 'darwin':
        return None
    try:
        result = subprocess.run(['xcrun', '-f', 'git'], capture_output=True, text=True, check=True, timeout=5)
    except (OSError, subprocess.SubprocessError):
        return None
    git = result.stdout.strip()
    if os.path.isabs(git) and os.access(git, os.X_OK):
        return os.path.dirname(git)


def plan_file(open_=()):
    """新布局的先后，参数是 [短名] 或 [(短名, 标题)]。"""
    rows = ['%d. `%s` %s\n' % (i, *(x if isinstance(x, tuple) else (x, x))) for i, x in enumerate(open_, 1)]
    return '# PLAN\n\n## Open\n' + ''.join(rows)


def inbox_file(name, prompt, blocks=(), *, kind='todo'):
    fields = [('name', name), ('kind', kind), ('blocks', blocks or None), ('created', '2026-11-28')]
    return _properties(fields) + '## Request\n\n' + prompt + '\n'


def _properties(fields):
    def value(v):
        return '[' + ', '.join(json.dumps(str(x), ensure_ascii=False) if ',' in str(x) else str(x) for x in v) + ']' if isinstance(v, (tuple, list)) else str(v)
    return '---\n' + ''.join('%s: %s\n' % (k, value(v)) for k, v in fields if v is not None) + '---\n\n'


def req_file(name, title, *, confirmed=True, confirmed_with='grill-with-docs', who=None, original='收到一个需求。'):
    """新布局的需求页。"""
    fields = [('name', name), ('title', title), ('from', 'owner'), ('who', who),
              ('confirmed', '2026-11-27' if confirmed else None), ('confirmed_with', confirmed_with if confirmed else None)]
    return _properties(fields) + '## 原始需求\n' + original + '\n\n## 需求目标\n做这个。\n\n## 不做范围\n没有。\n\n## 验收标准\n能用。\n\n## 技术路线\n照需求做。\n'


def step_file(name, title, *, req=None, kind=None, scope=None, difficulty='medium', types=('backend',), hits=(),
              aliases=None, repos=None, branches=None, after=None, done=None, text=None):
    """新布局的步文件。"""
    fields = [('name', name), ('title', title), ('req', req), ('kind', kind or ('fix' if req is None else None)),
              ('scope', scope), ('difficulty', difficulty), ('types', types), ('hits', hits if difficulty else None),
              ('aliases', aliases), ('repos', repos), ('branches', branches), ('after', after), ('done', done)]
    return _properties(fields) + (text or title) + '\n'


def layout_files():
    return {
        'PLAN.md': plan_file([('first', '第一项需求')]),
        'requirements/first.md': req_file('first', '第一项需求'),
        'steps/feat-x.md': step_file('feat-x', '做一件事', req='first', scope=['x/'], aliases=['A1']),
        'steps/feat-y.md': step_file('feat-y', '另一件', req='first', scope=['y/'], aliases=['A3']),
    }


def wait_for(cond, secs=10, what='条件'):
    """等 cond() 成立，最多 secs 秒，到了还不成立就算测试失败。测试里等东西都用它，不睡固定时间。"""
    end = time.time() + secs
    while not cond():
        if time.time() > end:
            raise AssertionError('等了 %d 秒，%s 还没成立' % (secs, what))
        time.sleep(0.05)  # wait: 轮询的间隔，真正等的是上面的条件


# ---------- 收进程、清目录 ----------

PREFIX = 'pgtest-'
OLD_AGE = 3600          # 名字里没进程号的老目录：这么久没动过才清
MAX_AGE = 24 * 3600     # 进程号还在（可能被别的进程重用了）：这么久没动过也清
OPEN = {}               # 还没收的临时项目：目录 -> Project
TEMPLATES = {}
STOP_WAIT = 5           # 收进程：SIGTERM 以后最多等这么久，再 SIGKILL


def mine(pid=None):
    """测试进程起的临时目录都以它开头（tests.py 按它核本趟留下了什么）。"""
    return os.path.join(os.path.realpath(tempfile.gettempdir()), '%s%d-' % (PREFIX, pid or os.getpid()))


def alive(pid):
    """进程还在；是自己的子进程、已经退了（僵尸）的顺手收掉，算不在。"""
    try:
        if os.waitpid(pid, os.WNOHANG)[0] == pid:
            return False
    except ChildProcessError:
        pass
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    return True


def procs_with(path):
    """命令行或环境变量里带 path 的进程 [(pid, 命令行开头)]，不含自己。测试起的进程环境里都有假 HOME，
    所以按临时目录认得出（macOS 的 ps -E 带环境变量；Linux 读 /proc）。"""
    out = []
    if os.path.isdir('/proc/self'):
        for pid in os.listdir('/proc'):
            if not pid.isdigit() or int(pid) == os.getpid():
                continue
            try:
                with open('/proc/%s/cmdline' % pid, 'rb') as f:
                    cmd = f.read().replace(b'\0', b' ').decode('utf-8', 'replace')
                with open('/proc/%s/environ' % pid, 'rb') as f:
                    env = f.read().replace(b'\0', b' ').decode('utf-8', 'replace')
            except OSError:
                continue
            if path in cmd or path in env:
                out.append((int(pid), cmd[:200]))
        return out
    ps = subprocess.run(['ps', '-wwE', '-axo', 'pid=,command='], capture_output=True, text=True).stdout
    for line in ps.splitlines():
        pid, _, cmd = line.strip().partition(' ')
        if pid.isdigit() and int(pid) != os.getpid() and path in cmd:
            out.append((int(pid), cmd[:200]))
    return out


def kill_with(path):
    """停掉带着 path 的进程（先 SIGTERM，等一会儿再 SIGKILL），返回停了几个。"""
    pids = [pid for pid, _ in procs_with(path)]
    for sig in (signal.SIGTERM, signal.SIGKILL):
        for pid in pids:
            try:
                os.kill(pid, sig)
            except OSError:
                pass
        end = time.time() + (STOP_WAIT if sig == signal.SIGTERM else 2)
        while time.time() < end and any(alive(pid) for pid in pids):
            time.sleep(0.05)  # wait: 等进程退，真正等的是上面的条件
        pids = [pid for pid in pids if alive(pid)]
        if not pids:
            break
    return len(pids)


def stop_group(proc):
    """收一个自成一组的子进程连同它组里的进程：先 SIGTERM，等不到再 SIGKILL。"""
    for sig in (signal.SIGTERM, signal.SIGKILL):
        try:
            os.killpg(proc.pid, sig)
        except OSError:
            pass
        try:
            proc.wait(STOP_WAIT)            # 收掉自己的子进程，组里别的由它收或过继给 launchd
        except subprocess.TimeoutExpired:
            continue
        end = time.time() + STOP_WAIT
        while time.time() < end:
            try:
                os.killpg(proc.pid, 0)
            except OSError:
                return
            time.sleep(0.05)  # wait: 等组里的都退，真正等的是上面的条件


def newest(path):
    """目录和它下面两层里最新的改动时刻。"""
    t = os.lstat(path).st_mtime
    for root, dirs, files in os.walk(path):
        depth = root[len(path):].count(os.sep)
        for n in dirs + files:
            try:
                t = max(t, os.lstat(os.path.join(root, n)).st_mtime)
            except OSError:
                pass
        if depth >= 1:
            dirs[:] = []
    return t


def sweep(top=None, now=None):
    """清上一趟被杀没删成的 pgtest- 目录：名字里的测试进程号没了就清（老样子不带号的一小时没动过才清），
    正在跑的另一套测试的不清；清之前停掉还带着它的进程。返回清掉的目录。"""
    top, now, out = top or tempfile.gettempdir(), now or time.time(), []
    try:
        names = os.listdir(top)
    except OSError:
        return out
    for name in names:
        path = os.path.realpath(os.path.join(top, name))
        if not name.startswith(PREFIX) or os.path.islink(os.path.join(top, name)) or not os.path.isdir(path):
            continue
        m = re.match(r'%s(\d+)-[a-z0-9_]+$' % PREFIX, name)
        try:
            age = now - newest(path)
        except OSError:
            continue
        if m and (int(m.group(1)) == os.getpid() or alive(int(m.group(1))) and age < MAX_AGE):
            continue                                    # 自己的，或另一套测试正在用
        if not m and age < OLD_AGE:
            continue
        kill_with(path)
        shutil.rmtree(path, ignore_errors=True)
        out.append(path)
    return out


def close_all():
    """收掉还没收的临时项目，返回它们的目录（测试没收的）。"""
    left = list(OPEN)
    for p in list(OPEN.values()):
        try:
            p.close(scan=True)
        except Exception as e:  # 收尾时别的照样收
            sys.stderr.write('收临时项目出错：%s %r\n' % (p.tmp, e))
    for project, _, _ in TEMPLATES.values():
        shutil.rmtree(project.tmp, ignore_errors=True)
    TEMPLATES.clear()
    return left


def leftovers(pre=None, secs=10):
    """以 pre（默认本进程的 mine()）开头的临时目录还在的、带着它们路径的进程（退出是异步的，最多等 secs 秒）。"""
    pre = pre or mine()
    top = os.path.dirname(pre)
    swept = ['目录 %s（导入时清掉了）' % d for d in SWEPT if d.startswith(pre)]

    def left():
        out = ['目录 %s' % os.path.join(top, n) for n in os.listdir(top) if os.path.join(top, n).startswith(pre)]
        return out + ['进程 %d %s' % x for x in procs_with(pre)]
    end = time.time() + secs
    while left() and time.time() < end:
        time.sleep(0.2)  # wait: 等进程退，真正等的是上面的条件
    return swept + left()


def _interrupted(signum, frame):
    raise KeyboardInterrupt('收到信号 %d' % signum)   # unittest 不吞 KeyboardInterrupt：一路退出去，atexit 收尾


if threading.current_thread() is threading.main_thread():
    for _sig in (signal.SIGTERM, signal.SIGHUP):
        if signal.getsignal(_sig) == signal.SIG_DFL:
            signal.signal(_sig, _interrupted)
atexit.register(close_all)
SWEPT = sweep()         # 导入时清掉的：tests.py --left 要把其中本趟的也算留下的


@lru_cache(maxsize=1)
def _preload_pgtool():
    sys.path.insert(0, SRC)
    try:
        import pgtool
        for module in pkgutil.iter_modules(pgtool.__path__):
            if module.name != '__main__':
                importlib.import_module('pgtool.' + module.name)
    finally:
        sys.path.pop(0)
    # Git 的本地环境变量名只由可执行文件决定，可随导入的模块一起继承。
    from pgtool import planstore
    git_dir = _git_dir()
    if not git_dir or shutil.which('git') in ('/usr/bin/git', os.path.join(git_dir, 'git')):
        with suppress(OSError, subprocess.SubprocessError):
            planstore._git_local_variables()


def _completed(cmd, code, out, err, check):
    if check and code:
        raise AssertionError('%s 退出码 %d\n%s%s' % (' '.join(cmd), code, out, err))
    return subprocess.CompletedProcess(cmd, code, out, err)


def _share_script(path, data):
    """按内容共用只读脚本。各测试进程同时首次写入时，也只留下一个缓存文件。"""
    kept = SCRIPTS / hashlib.sha256(data).hexdigest()
    if not kept.exists():
        SCRIPTS.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(dir=SCRIPTS, delete=False) as file:
            temporary = Path(file.name)
            try:
                file.write(data)
                file.close()
                temporary.chmod(0o555)
                with suppress(FileExistsError):
                    os.link(temporary, kept)
            finally:
                temporary.unlink(missing_ok=True)
    path.unlink(missing_ok=True)
    try:
        os.link(kept, path)
    except OSError as exc:
        if exc.errno != errno.EXDEV:
            raise
        path.write_bytes(data)
        path.chmod(0o755)


def _detach_file(path):
    """拆开硬链再写，返回应恢复的权限。"""
    with suppress(FileNotFoundError):
        info = path.lstat()
        if stat.S_ISREG(info.st_mode) and info.st_nlink > 1:
            path.unlink()
            return stat.S_IMODE(info.st_mode) | stat.S_IWUSR
    return None


def _copy_file(src, dst):
    info = os.lstat(src)
    # 只保留共享脚本的硬链，Git 对象和其他文件照常拷贝。
    if info.st_nlink > 1 and stat.S_IMODE(info.st_mode) == 0o555:
        try:
            return os.link(src, dst)
        except OSError as exc:
            if exc.errno != errno.EXDEV:
                raise
            shutil.copy2(src, dst)
            os.chmod(dst, 0o755)
            return dst
    return shutil.copy2(src, dst)


@lru_cache(maxsize=1)
def _copyfile():
    if sys.platform == 'darwin':
        import ctypes
        copy = ctypes.CDLL(None).copyfile
        copy.argtypes = [ctypes.c_char_p, ctypes.c_char_p, ctypes.c_void_p, ctypes.c_uint32]
        return copy


def _copy_template(kind, target):
    if kind not in TEMPLATES:
        template = Project.__new__(Project)
        template._prepare()
        try:
            if kind == 'git':
                template._build()
            else:
                _copy_template('git', template.tmp)
                template.pg('plan', 'init', '--root', template.root, check=True)
                if kind == 'plan':
                    template.locations()
                else:
                    template.seed_layout(None, hooks=kind == 'hooks', pristine=True)
            top = Path(template.tmp)
            files = [path for path in top.rglob('*') if path.is_file() and not path.is_symlink()]
            paths = [path.relative_to(top) for path in files if os.fsencode(top) in path.read_bytes()]
            scripts = [path.relative_to(top) for path in files
                       if (info := path.stat()).st_nlink > 1 and stat.S_IMODE(info.st_mode) == 0o555]
            TEMPLATES[kind] = template, paths, scripts
            OPEN.pop(template.tmp)
        except BaseException:
            template.close(scan=True)
            raise

    template, paths, scripts = TEMPLATES[kind]
    source, dest = Path(template.tmp), Path(target)
    fresh = not (dest / 'proj').exists()
    if fresh:
        parts = ('proj', 'home', 'origin.git', 'stub')
    elif kind == 'hooks':
        parts = ('proj', 'home')
    else:
        # 已有仓库来自同一模板，只补计划接入写入的本地配置。
        shutil.copyfile(source / 'proj/.git/config', dest / 'proj/.git/config')
        parts = ('home',)
    copy = _copyfile()
    recursive_clone = (1 << 15) | (1 << 24)  # COPYFILE_RECURSIVE | COPYFILE_CLONE
    for part in parts:
        folder = dest / part
        if folder.exists():
            shutil.rmtree(folder)
        if copy and copy(os.fsencode(source / part), os.fsencode(folder), None, recursive_clone) == 0:
            # APFS 克隆保留内容和权限，但不会继承模板脚本的硬链。
            for rel in scripts:
                if rel.parts[0] == part:
                    (dest / rel).unlink()
                    _copy_file(source / rel, dest / rel)
        else:
            if folder.exists():
                shutil.rmtree(folder)
            shutil.copytree(source / part, folder, symlinks=True, copy_function=_copy_file)
    for rel in paths:
        if rel.parts[0] in parts or rel.as_posix() == 'proj/.git/config':
            path = dest / rel
            data = path.read_bytes().replace(os.fsencode(source), os.fsencode(dest))
            mode = _detach_file(path)
            path.write_bytes(data)
            if mode is not None:
                path.chmod(mode)
    return {key: value.replace(template.tmp, target)
            for key, value in template._locations.get(template.root, {}).items()}


class Project:
    def __init__(self, *, managed=False):
        self._init_from_template('plan' if managed else 'git')

    def _init_from_template(self, kind):
        self._prepare()
        try:
            paths = _copy_template(kind, self.tmp)
        except BaseException:
            self.close(scan=True)
            raise
        if paths:
            self._locations[self.root] = paths
        self._untouched = kind == 'git'

    @classmethod
    def with_layout(cls, files=None, *, hooks=False, **cfg):
        """直接复制已接入的夹具，跳过先复制未接入仓库的中间步骤。"""
        if files is None and not cfg:
            project = cls.__new__(cls)
            project._init_from_template('hooks' if hooks else 'layout')
            return project
        project = cls(managed=True)
        try:
            project.seed_layout(files, hooks=hooks, pristine=True, **cfg)
        except BaseException:
            project.close(scan=True)
            raise
        return project

    def _prepare(self):
        self.tmp = os.path.realpath(tempfile.mkdtemp(prefix='%s%d-' % (PREFIX, os.getpid())))   # macOS 的 /var 是 /private/var 的链接
        self.procs = []
        OPEN[self.tmp] = self
        self.home = os.path.join(self.tmp, 'home')
        self.stub = os.path.join(self.tmp, 'stub')
        self.remote = os.path.join(self.tmp, 'origin.git')
        self.root = os.path.join(self.tmp, 'proj')
        self._plan_checkout = self.root
        self._locations = {}
        self._paseo_fixture = False
        self._untouched = False
        self.calls = os.path.join(self.tmp, 'stub-calls')
        self.allowed = set()
        git_dir = _git_dir()
        path = [self.stub, git_dir] if git_dir else [self.stub]
        self.env = dict(os.environ, HOME=self.home, PATH=os.pathsep.join(path + [os.environ.get('PATH', '')]),
                        PYTHONPATH=SRC, PYTHONPYCACHEPREFIX=PYCACHE, GIT_CONFIG_NOSYSTEM='1',
                        GIT_TEMPLATE_DIR='',  # 临时仓只装测试需要的钩子，不拷 Git 的 *.sample。
                        GIT_AUTHOR_NAME='t', GIT_AUTHOR_EMAIL='t@example.invalid',
                        GIT_COMMITTER_NAME='t', GIT_COMMITTER_EMAIL='t@example.invalid')
        for k in ('PYTHONDONTWRITEBYTECODE', 'GIT_DIR', 'GIT_WORK_TREE',
                  'CLAUDE_CONFIG_DIR', 'CLAUDE_EFFORT', 'CLAUDE_CODE_SESSION_ID',
                  'CODEX_HOME', 'CODEX_THREAD_ID', 'CODEX_SESSION_ID',  # 会话记录照假 HOME 找
                  'PYTEST_ADDOPTS', 'GOFLAGS', 'NODE_OPTIONS'):  # pg health 给外层测试进程加的跑法
            self.env.pop(k, None)
        for k in tuple(self.env):
            if k.startswith(('PASEO_', 'PG_')):  # 外层 pg health、pg quota run 设的额度和跑法
                del self.env[k]
        self.env.update(PASEO_HOME=os.path.join(self.home, '.paseo'), PG_LANG='zh', TZ='Asia/Shanghai')

    def _build(self):
        os.makedirs(self.home)
        # 夹具仓库用完即删，省掉额外的磁盘同步和自动维护进程。
        Path(self.home, '.gitconfig').write_text(
            '[maintenance]\n\tauto = false\n[gc]\n\tauto = 0\n[core]\n\tfsync = none\n', encoding='utf-8')
        os.makedirs(self.stub)
        self.stub_script('launchctl', 'exit 0')
        self.stub_script('paseo', 'exit 127')
        self.stub_script('claude', 'echo "$(basename "$0") $*" >> "$(dirname "$0")/../stub-calls"\n'
                         'echo "测试调了真代理命令的替身：$(basename "$0") $*" >&2\nexit 1')
        self.git(self.tmp, 'init', '-q', '--bare', '-b', 'main', self.remote)
        self.git(self.tmp, 'clone', '-q', self.remote, self.root)
        self.write('README.md', '测试\n')
        self.git(self.root, 'add', '-A')
        self.git(self.root, 'commit', '-q', '--no-verify', '-m', 'chore: 起仓库')
        self.git(self.root, 'push', '-q', 'origin', 'HEAD:main')

    def stub_script(self, name, body):
        """替身目录（PATH 最前面）里放一个叫 name 的 sh 脚本。"""
        self._untouched = False
        _share_script(Path(self.stub, name), ('#!/bin/sh\n%s\n' % body).encode('utf-8'))

    def _share_hooks(self):
        from pgtool.hooks import GUARDS, MARK
        for directory, dirs, _ in os.walk(self.tmp):
            if '.git' not in dirs:
                continue
            dirs.remove('.git')
            for name in ('commit-msg', *GUARDS):
                path = Path(directory, '.git', 'hooks', name)
                with suppress(FileNotFoundError):
                    info = path.lstat()
                    if stat.S_ISREG(info.st_mode) and info.st_nlink == 1 and info.st_mode & stat.S_IXUSR:
                        data = path.read_bytes()
                        if MARK.encode('utf-8') in data:
                            _share_script(path, data)

    def fake_claude(self, rows):
        """要测代理那段的：claude agents --json 吐 rows（官方格式：sessionId、name、status、cwd），别的子命令报错。"""
        data = os.path.join(self.stub, 'claude-agents.json')
        with open(data, 'w', encoding='utf-8') as f:
            json.dump(rows, f, ensure_ascii=False)
        self.stub_script('claude', '[ "$1 $2" = "agents --json" ] && exec cat %s\necho "假 claude 只认 agents --json" >&2\nexit 1'
                         % shlex.quote(data))

    def fake_paseo(self, agents, permissions=()):
        self._paseo_fixture = True
        self.env['PASEO_CLI'] = os.path.join(self.stub, 'paseo')
        listed, permits = (shlex.quote(json.dumps(rows, ensure_ascii=False)) for rows in (agents, permissions))
        self.stub_script('paseo', f'''case "$*" in
"ls --global --all --json --home $PASEO_HOME") printf '%s\\n' {listed} ;;
"permit ls --json --home $PASEO_HOME") printf '%s\\n' {permits} ;;
*) exit 2 ;;
esac''')

    def allow_stub(self, name):
        """这个测试就是要调替身 name：close() 不报它。"""
        self.allowed.add(name)

    def stub_calls(self):
        """调过的替身（没 allow_stub 的）：[[命令, 参数…]]。"""
        try:
            with open(self.calls, encoding='utf-8') as f:
                rows = [l.split() for l in f.read().splitlines() if l.strip()]
        except OSError:
            return []
        return [r for r in rows if r[0] not in self.allowed]

    def close(self, scan=False):
        """收掉起的进程，删临时目录；删不掉报错。scan：再按目录找一遍别的带着它的进程（测试没收、被中断时）。
        测试调了没认的替身（真代理命令那些），目录删完以后报错。"""
        if self.tmp not in OPEN:
            return
        called = self.stub_calls()
        try:
            for proc in self.procs:
                stop_group(proc)
            if scan or self.procs:
                kill_with(self.tmp)
            for _ in range(3):
                shutil.rmtree(self.tmp, ignore_errors=True)
                if not os.path.exists(self.tmp):
                    break
                kill_with(self.tmp)                     # 有进程还在往里写
            if os.path.exists(self.tmp):
                raise AssertionError('临时目录删不掉：%s' % self.tmp)
        finally:
            OPEN.pop(self.tmp, None)
        if called:
            raise AssertionError('测试调了真外部命令的替身（要测就用 fake_claude，或 allow_stub）：%s'
                                 % '；'.join(' '.join(c) for c in called))

    # ---------- 跑命令 ----------

    def run(self, cmd, cwd=None, input=None, env=None, check=False):
        """跑一条命令等它完（自成一组：超时、被中断时整组收，不留孙进程）。"""
        self._untouched = False
        proc = subprocess.Popen(cmd, cwd=cwd or self.root, stdin=subprocess.PIPE if input is not None else subprocess.DEVNULL,
                                stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
                                env=dict(self.env, **(env or {})), start_new_session=True)
        try:
            out, err = proc.communicate(input, timeout=COMMAND_TIMEOUT)
        except BaseException:
            try:
                os.killpg(proc.pid, signal.SIGKILL)
            except OSError:
                pass
            proc.communicate()
            raise
        return _completed(cmd, proc.returncode, out, err, check)

    def _run_python(self, cmd, *, real, cwd=None, input=None, env=None, check=False):
        if real is not None:
            return self.run(cmd, cwd=cwd, input=input, env=env, check=check)
        from harness_process import fork_python
        self._untouched = False
        _preload_pgtool()
        environment = dict(self.env, **(env or {}))
        git_dir = _git_dir()
        git = os.path.join(git_dir, 'git') if git_dir else shutil.which('git')
        trace_git = any(key.startswith('GIT_TRACE') for key in environment)
        other_git = shutil.which('git', path=environment['PATH']) != git
        result = fork_python(cmd, cwd or self.root, input, environment, COMMAND_TIMEOUT,
                             reset_git_cache=trace_git or other_git)
        return _completed(cmd, *result, check)

    def spawn(self, cmd, stdout=None, cwd=None):
        """起一个后台进程，自成一组，close() 时整组收。stdout 给文件就连 stderr 一起写进去。"""
        proc = subprocess.Popen(cmd, cwd=cwd or self.root, env=self.env, stdin=subprocess.DEVNULL,
                                stdout=stdout or subprocess.DEVNULL, stderr=subprocess.STDOUT, start_new_session=True)
        self.procs.append(proc)
        return proc

    def git(self, cwd, *args, **kw):
        return self.run(['git'] + list(args), cwd=cwd, check=kw.pop('check', True), **kw)

    def install_push_hook(self):
        """测推送钩子时，造提交不需要反复执行提交钩子。"""
        self.pg('hooks', check=True)
        self.remove_commit_hooks()

    def remove_commit_hooks(self):
        for name in ('commit-msg', 'pre-commit', 'pre-merge-commit'):
            Path(self.path('.git', 'hooks', name)).unlink(missing_ok=True)

    def pg(self, *args, real=None, real_paseo_timeout=False, **kw):
        entry = ['-m', 'pgtool']
        if self._paseo_fixture and not real_paseo_timeout:
            # 正常回包用例给替身留出调度时间。有意超时的用例单独测生产期限。
            entry = ['-c', 'from pgtool import agents, cli; agents.PASEO_TIMEOUT = 10; cli.main()']
        result = self._run_python([sys.executable, *entry, *args], real=real, **kw)
        installs = args[:1] == ('hooks',) or args[:1] == ('init',) and '--hooks' in args
        if installs and result.returncode == 0 and {'--check', '--help', '-h'}.isdisjoint(args):
            self._share_hooks()
        return result

    def start(self, *args, effort='medium', **kw):
        return self.pg('start', *args, *([] if effort is None else ['--effort', effort]), **kw)

    def py(self, code, *, real=None, **kw):
        """在假 HOME 里执行一段 Python。"""
        return self._run_python([sys.executable, '-c', code], real=real, **kw)

    # ---------- 文件和配置 ----------

    def path(self, *p):
        return os.path.join(self.root, *p)

    def write(self, rel, text, root=None):
        self._untouched = False
        path = Path(root or self.root, rel)
        path.parent.mkdir(parents=True, exist_ok=True)
        mode = _detach_file(path)
        path.write_text(text, encoding='utf-8')
        if mode is not None:
            path.chmod(mode)

    def locations(self, *, cwd=None, env=None, fresh=False):
        """按检出目录复用路径；换过计划位置或要验证定位时用 fresh，另给环境时现查。"""
        cwd = os.path.abspath(cwd or self.root)
        if env is None and not fresh and cwd in self._locations:
            return self._locations[cwd].copy()
        paths = json.loads(self.pg('plan', 'path', '--json', cwd=cwd, env=env, check=True).stdout)
        if env is None:
            self._locations[cwd] = paths.copy()
        return paths

    def plan_path(self, *parts):
        return os.path.join(self.locations(cwd=self._plan_checkout)['dir'], *parts)

    def data_path(self, *parts):
        return Path(self.env['PASEO_HOME'], 'plugin-data', 'projectgarden', *parts)

    def state_path(self, *parts):
        return Path(self.locations(cwd=self._plan_checkout)['state'], *parts)

    def cache_path(self, *parts):
        return self.data_path('cache', self.state_path().name, *parts)

    def read_plan(self, path, revision='HEAD'):
        return self.git(self.plan_path(), 'show', revision + ':' + path).stdout

    def write_plan(self, path, contents):
        self.write(path, contents, root=self.plan_path())

    def commit_plan(self):
        """装入特定状态的计划样例，测试各命令怎样处理它。"""
        plan = self.plan_path()
        self.git(plan, 'add', '-A')
        self.git(plan, 'commit', '-q', '--allow-empty', '-m', 'docs(plan): 写测试样例')
        self.git(plan, 'update-ref', 'refs/pg/validated', 'HEAD')

    def machine_config(self, **fields):
        path = 'plugin-data/projectgarden/projects.json'
        root = self.env['PASEO_HOME']
        file = os.path.join(root, path)
        with open(file, encoding='utf-8') as f:
            config = json.load(f)
        self.write(path, json.dumps(dict(config, **fields)), root=root)

    def write_config(self, config):
        cfg = dict(config)
        locations = self.locations(cwd=self._plan_checkout)
        with open(locations['local'], encoding='utf-8') as f:
            local = json.load(f)
        for key in ('worktrees', 'ssh_fallback', 'line_limit'):
            if key in cfg:
                local[key] = cfg.pop(key)
        if 'repos' in cfg:
            cfg['repos'] = [dict(repo) for repo in cfg['repos']]
            for repo in cfg['repos']:
                if os.path.isabs(repo['path']):
                    repo['path'] = os.path.relpath(repo['path'], self.root)
                if listing := repo.pop('real_info', None):
                    local['real_info'][repo['name']] = listing
        self.write('local.json', json.dumps(local), root=locations['state'])
        self.write_plan('config.json', json.dumps(cfg, ensure_ascii=False) + '\n')
        self.commit_plan()

    def config(self, **kw):
        """改项目配置。check=<命令> 写进第一个仓库。"""
        with open(self.plan_path('config.json'), encoding='utf-8') as f:
            cfg = json.load(f)
        check = kw.pop('check', None)
        cfg.update(kw)
        if check is not None:
            cfg['repos'][0]['check'] = check
        self.write_config(cfg)

    def init_layout(self, files=None, *, checkout=None, hooks=False, **cfg):
        """在临时托管仓放计划样例，按需给代码仓装钩子。"""
        untouched = self._untouched and not self.procs and sorted(os.listdir(self.root)) == ['.git', 'README.md']
        self._plan_checkout = os.path.abspath(checkout or self.root)
        self._locations.clear()
        isolated = (self.env['PASEO_HOME'] == os.path.join(self.home, '.paseo') and
                    self.env['PG_LANG'] == 'zh')
        pristine = checkout is None and untouched and isolated and os.listdir(self.home) == ['.gitconfig']
        if pristine:
            default = files is None and not cfg
            kind = ('hooks' if hooks else 'layout') if default else 'plan'
            paths = _copy_template(kind, self.tmp)
            if paths:
                self._locations[self.root] = paths
            self._untouched = False
            if default:
                return
        else:
            self.pg('plan', 'init', '--root', self._plan_checkout, check=True)
        self.seed_layout(files, hooks=hooks, pristine=pristine, **cfg)

    def seed_layout(self, files, *, hooks=False, pristine=False, **cfg):
        """在已接入的项目里写测试计划和代码样例。"""
        for rel, contents in (layout_files() if files is None else files).items():
            self.write_plan(rel, contents)
        config = dict({'name': '测试项目', 'repos': [{'name': 'proj', 'path': '.'}], 'agents': []}, **cfg)
        self.write_config(config)
        if hooks:
            self.pg('hooks', cwd=self._plan_checkout, check=True)
        if not pristine:
            self.git(self.root, 'add', '-A')
            self.git(self.root, 'commit', '-q', '--allow-empty', '--no-verify', '-m', 'chore: 接入 Project Garden')
            self.git(self.root, 'push', '-q', '--no-verify', 'origin', 'HEAD:main')

    def commit(self, cwd, rel, text, msg, *, verify=True):
        self.write(rel, text, root=cwd)
        self.git(cwd, 'add', '-A')
        options = [] if verify else ['--no-verify']
        return self.git(cwd, 'commit', '-q', *options, '-m', msg, check=False)

    def head(self, cwd=None):
        return self.git(cwd or self.root, 'rev-parse', 'HEAD').stdout.strip()

    def remote_has(self, ref):
        return self.git(self.root, 'ls-remote', 'origin', ref).stdout.strip() != ''

    def stale(self):
        """对账的文字（取一次远端再算）。"""
        code = ('import json\nfrom pgtool import core as C\nC.load_config(%r)\nC.fetch_once()\n'
                'print(json.dumps(C.collect()["stale"], ensure_ascii=False))') % self.plan_path('config.json')
        return json.loads(self.py(code, check=True).stdout)

    def status(self, **kw):
        return json.loads(self.pg('status', '--json', check=True, **kw).stdout)

    def step_state(self, name):
        status = self.status()
        rows = [s for r in status['requirements'] for s in r['steps']] + status['standalone_steps']
        return next(s['state'] for s in rows if s['step'] == name)
