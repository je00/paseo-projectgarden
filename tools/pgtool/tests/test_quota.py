# -*- coding: utf-8 -*-
"""用真 flock、进程会话和信号，额度和配置全在 harness 的假 HOME。"""
from contextlib import contextmanager, ExitStack
import fcntl
from functools import partial
import json
import os
from pathlib import Path
import signal
import sys
import tempfile
import time
import unittest
from unittest import mock

from harness import Project, SRC, wait_for

sys.path.insert(0, SRC)
from pgtool import health_times as T, quota as Q  # noqa: E402

PG = [sys.executable, '-m', 'pgtool']
FIXTURE = Path(__file__).resolve().parents[3] / 'spec/fixtures/quota.json'
NOTE = '''
import os, sys, time
from pathlib import Path
path, jobs = sys.argv[1:]
assert os.environ['PG_QUOTA_JOBS'] == jobs
Path(path).write_text(jobs + ' ' + str(os.getpid()))
while not Path(path + '.done').exists():
    time.sleep(0.01)  # wait: 等测试让出份数
'''
NESTED = '''
import os, subprocess, sys
pg = [sys.executable, '-m', 'pgtool', 'quota', 'run']
report = [sys.executable, '-c', "import os; print(os.environ['PG_QUOTA_JOBS'])"]
def run(args, env=None):
    print(subprocess.check_output(pg + args, env=env, text=True).strip(), flush=True)
run(['--', *report])
run(['--max', '1', '--', sys.executable, '-c',
     'import subprocess, sys; subprocess.run(sys.argv[1:], check=True)', *pg, '--', *report])
env = dict(os.environ)
del env['PG_QUOTA_JOBS']
run(['--', *report], env=env)
'''


class QuotaDefaults(unittest.TestCase):
    def test_Linux额度优先用物理核_判忙仍用逻辑核(self):
        cpuinfo = '\n\n'.join(f'processor: {i}\nphysical id: {i // 4}\ncore id: {i % 2}' for i in range(8))
        self.addCleanup(Q._hardware_cores.cache_clear)
        with mock.patch.dict(os.environ), mock.patch.object(sys, 'platform', 'linux'), \
                mock.patch.object(Q, 'perf_cores', return_value=None), mock.patch.object(os, 'cpu_count', return_value=8):
            os.environ.pop('PG_HEALTH_CPUS', None)
            for topology, expected in ((cpuinfo, 4), ('processor: 0\ncore id: 0', 8)):
                with self.subTest(expected=expected), mock.patch('builtins.open', mock.mock_open(read_data=topology)):
                    Q._hardware_cores.cache_clear()
                    self.assertEqual(Q.default_limit(), expected)
                    self.assertEqual(T.cpus_now(perf=lambda: None), 8)


class QuotaRelease(unittest.TestCase):
    def test_归还多份期间不能领到部分份数(self):
        attempts = []

        def after_close(close):
            close()
            if not attempts:
                with Q.reserve(wait=False) as next_grant:
                    attempts.append(next_grant.jobs if next_grant else None)

        with tempfile.TemporaryDirectory() as directory, ExitStack() as hooks, \
                mock.patch.object(Q, '_directory', return_value=Path(directory)), \
                mock.patch.object(Q, 'limit', return_value=4):
            with Q.reserve() as first:
                for file in first.files.values():
                    hooks.enter_context(mock.patch.object(file, 'close', side_effect=partial(after_close, file.close)))
            self.assertEqual(attempts, [None])
            with Q.reserve(wait=False) as next_grant:
                self.assertEqual(next_grant.jobs, 4)


class QuotaProject(unittest.TestCase):
    def setUp(self):
        self.p = Project()
        self.addCleanup(self.p.close)
        self.p.env['PG_HEALTH_CPUS'] = '4'
        self.root = Path(self.p.root)
        self.directory = self.p.data_path('machine', 'quota')
        self.machine = self.p.data_path('config', 'machine.json')
        self.machine.parent.mkdir(parents=True, exist_ok=True)
        self.fixture = json.loads(FIXTURE.read_text())
        self.machine.write_text(json.dumps(self.fixture['machine']))

    def pg(self, *args):
        return self.p.pg('quota', *args, check=True)

    def status(self):
        return json.loads(self.pg('--json').stdout)

    def start(self, *args, output=None, maximum=None):
        options = [] if maximum is None else ['--max', str(maximum)]
        return self.p.spawn([*PG, 'quota', 'run', *options, '--', *args], stdout=output)

    def ready(self, path, process):
        wait_for(lambda: path.exists() and path.stat().st_size or process.poll() is not None, what=str(path))
        self.assertIsNone(process.poll())

    def hold(self, name, maximum=None):
        return self.start(sys.executable, '-c', NOTE, name, '{jobs}', maximum=maximum)

    def finish(self, process, name=None, code=0):
        if name:
            (self.root / (name + '.done')).touch()
        self.assertEqual(process.wait(timeout=15), code)


class QuotaAllocation(QuotaProject):
    def test_先到拿满等待后到_max_1_时另一边拿剩下的(self):
        self.assertEqual(self.status(), self.fixture['idle'])
        self.assertEqual(self.pg('run', '--', 'echo', '--help', '{jobs}').stdout.strip(), '--help 4')
        for maximum, first_jobs, next_jobs in [(None, 4, 4), (1, 1, 3)]:
            with self.subTest(maximum=maximum):
                for name in ('first', 'second', 'first.done', 'second.done'):
                    (self.root / name).unlink(missing_ok=True)
                first = self.hold('first', maximum)
                self.ready(self.root / 'first', first)
                status = self.status()
                self.assertEqual(len(status['slots']), first_jobs, status)
                self.assertEqual({slot['pid'] for slot in status['slots']}, {first.pid})
                self.assertTrue(all(slot['command'] for slot in status['slots']))
                second = self.hold('second')
                if maximum is None:
                    with self.assertRaises(AssertionError):
                        wait_for((self.root / 'second').exists, secs=0.25, what='份数没还时后到的命令未启动')
                    self.assertIsNone(second.poll())
                    self.finish(first, 'first')
                self.ready(self.root / 'second', second)
                granted = int((self.root / 'second').read_text().split()[0])
                self.finish(second, 'second')
                if maximum is not None:
                    self.finish(first, 'first')
                self.assertEqual(granted, next_jobs)

    def test_排队重读额度_高编号的旧份数算占用(self):
        first = self.hold('first', 3)
        self.ready(self.root / 'first', first)
        high = self.hold('high')
        self.ready(self.root / 'high', high)
        second = self.hold('second')
        self.pg('set', '2')
        self.assertEqual([slot['slot'] for slot in self.status()['slots']], [1, 2, 3, 4])
        self.finish(first, 'first')
        self.ready(self.root / 'second', second)
        self.assertEqual((self.root / 'second').read_text().split()[0], '1')
        self.finish(second, 'second')
        self.finish(high, 'high')
        third = self.hold('third')
        self.ready(self.root / 'third', third)
        self.assertEqual((self.root / 'third').read_text().split()[0], '2')
        self.finish(third, 'third')
        self.assertTrue((self.directory / 'slot-4').is_file())
        self.machine.write_text('{"quota": 2, "future_setting": 7}')
        self.pg('set', 'default')
        self.assertEqual(json.loads(self.machine.read_text()), {'future_setting': 7})
        self.assertIsNone(self.status()['configured'])
        self.assertEqual(self.status()['quota'], 4)

    def test_持有者被杀后命令还活着_立即领到全数(self):
        first = self.hold('first')
        self.ready(self.root / 'first', first)
        command = int((self.root / 'first').read_text().split()[1])
        first.kill()
        self.finish(first, code=-signal.SIGKILL)
        out = self.pg('run', '--', 'echo', '{jobs}')
        self.assertEqual(out.stdout.strip(), '4')
        os.kill(command, 0)
        (self.root / 'first.done').touch()


class QuotaNesting(QuotaProject):
    def test_领份时不能把新进程号的末位认成祖先(self):
        slot = self.directory / 'slot-1'
        open_lock = Q.OS.open_lock

        def open_during_claim(path, **options):
            file = open_lock(path, **options)
            if path == slot and not options['write']:
                read = file.read

                def read_then_claim(size):
                    data = read(size)
                    # 旧记录的前 19 个空格读完时发布新记录。逐字节读会拼出 PID 1。
                    if file.tell() >= 19:
                        file.read = read
                        Q._write(writer, 4321)
                    return data

                file.read = read_then_claim
            return file

        with self.block_mutex(), Q._lock(slot) as writer, mock.patch.dict(os.environ, self.p.env, clear=True), \
                mock.patch.object(Q.OS, 'ancestors', return_value={1}), \
                mock.patch.object(Q.OS, 'open_lock', open_during_claim):
            Q._write(writer, 0)
            with Q.reserve(1, wait=False) as grant:
                self.assertIsNone(grant)
        self.assertEqual(Q._holder(slot), (4321, 0))

    def test_持有记录没读全不能把会话号的前缀当成会话号(self):
        with self.block_mutex():
            slot = self.directory / 'slot-1'
            with Q._lock(slot) as writer:
                Q._write(writer, 4321, 1234)
                writer.truncate(writer.tell() - 2)
                self.assertEqual(Q._holder(slot), (0, 0))

    def test_祖先和环境的上限_过期的环境单独不算(self):
        self.p.env['PG_QUOTA_JOBS'] = '1'
        out = self.pg('run', '--', sys.executable, '-c', NESTED)
        self.assertEqual(out.stdout.splitlines(), ['4', '1', '4'])

    def test_过继的后代还在同一会话(self):
        script = '''
import os, subprocess, sys, time
from pathlib import Path
pg = [sys.executable, '-m', 'pgtool', 'quota', 'run']
child = """import os, time
from pathlib import Path
parent = os.getppid()
while os.getppid() == parent:
    Path('forked').touch()
    time.sleep(0.01)  # wait: 等父进程退出
os.environ.pop('PG_QUOTA_JOBS', None)
os.execv(__import__('sys').executable, __import__('sys').argv[1:])"""
subprocess.run([sys.executable, '-c', """
import subprocess, sys, time
from pathlib import Path
with open('result', 'w') as out:
    subprocess.Popen([sys.executable, *sys.argv[1:]], stdout=out)
while not Path('forked').exists():
    time.sleep(0.01)  # wait: 子进程记下原父进程后再退
""", '-c', child, *pg, '--', sys.executable, '-c', "import os; print(os.environ['PG_QUOTA_JOBS'])"], check=True)
while not Path('result').stat().st_size:
    time.sleep(0.01)  # wait: 等被过继的内层完成
print(Path('result').read_text().strip())
'''
        self.p.env['PG_QUOTA_WAIT_SECONDS'] = '1'
        self.assertEqual(self.pg('run', '--', sys.executable, '-c', script).stdout.strip(), '4')

    @contextmanager
    def block_mutex(self):
        self.directory.mkdir(parents=True, exist_ok=True)
        with (self.directory / 'take.lock').open('a') as mutex:
            fcntl.flock(mutex, fcntl.LOCK_EX | fcntl.LOCK_NB)
            yield

    def test_普通队列或短锁超时只超领一次_内层认得(self):
        self.p.env['PG_QUOTA_WAIT_SECONDS'] = '0.15'
        for short_lock in (False, True):
            with self.subTest(short_lock=short_lock):
                if short_lock:
                    with self.block_mutex():
                        self.overflow()
                else:
                    first = self.hold('first')
                    self.ready(self.root / 'first', first)
                    self.overflow()
                    self.finish(first, 'first')

    def overflow(self):
        out = self.pg('run', '--', sys.executable, '-c', NESTED)
        self.assertEqual(out.stdout.splitlines(), ['1', '1', '1'])
        self.assertEqual(out.stderr.count('超领'), 1, out.stderr)


class QuotaTermination(QuotaProject):
    def test_TERM_命令和同组后台收到信号_活进程退出才还份(self):
        script = '''
import signal, subprocess, sys
from pathlib import Path
child = """import signal, time
from pathlib import Path
def stop(*_):
    Path('signaled').touch()
    while not Path('release').exists():
        time.sleep(0.01)  # wait: 模拟测试子进程收尾
    raise SystemExit
signal.signal(signal.SIGTERM, stop)
Path('ready').write_text('ready')
signal.pause()
"""
subprocess.Popen([sys.executable, '-c', child]).wait()
'''
        first = self.start(sys.executable, '-c', script)
        self.ready(self.root / 'ready', first)
        first.terminate()
        wait_for((self.root / 'signaled').exists, what='测试子进程收到 TERM')
        self.assertEqual(len(self.status()['slots']), 4)
        self.assertIsNone(first.poll())
        (self.root / 'release').touch()
        self.finish(first, code=128 + signal.SIGTERM)
        self.assertEqual(self.status()['slots'], [])

    def test_TERM_命令启动前记下并补发(self):
        early = '''
import os, signal, sys
from unittest.mock import patch
from pgtool import cli, quota
popen = quota.subprocess.Popen
def start(*args, **kwargs):
    if kwargs.get('start_new_session'):
        os.kill(os.getpid(), signal.SIGTERM)
    return popen(*args, **kwargs)
with patch.object(quota.subprocess, 'Popen', start):
    sys.exit(cli.main())
'''
        result = self.p.run([sys.executable, '-c', early, 'quota', 'run', '--',
                             sys.executable, '-c', 'import signal; signal.pause()'])
        self.assertEqual(result.returncode, 128 + signal.SIGTERM, result.stderr)
        self.assertEqual(self.status()['slots'], [])

    def test_TERM_十秒后杀掉还活着的整组(self):
        command = '''
import os, signal
from pathlib import Path
signal.signal(signal.SIGTERM, signal.SIG_IGN)
Path('ignores').write_text(str(os.getpid()))
signal.pause()
'''
        first = self.start(sys.executable, '-c', command)
        self.ready(self.root / 'ignores', first)
        began = time.monotonic()
        first.terminate()
        self.finish(first, code=128 + signal.SIGTERM)
        self.assertGreaterEqual(time.monotonic() - began, 9.8)
        self.assertEqual(self.status()['slots'], [])


class QuotaStress(QuotaProject):
    def test_十二进程每个四十轮_同一份没有重发(self):
        # 同一进程反复领还，实际争用 flock，避开 480 次解释器启动。
        worker = '''
import time
from pathlib import Path
from pgtool.quota import reserve
for _ in range(40):
    with reserve(1) as lease:
        slot, = lease.files
        marker = Path('claimed-' + slot.name)
        with marker.open('x'):
            time.sleep(0.002)  # wait: 两个持有者重叠时能撞上同一个记号
        marker.unlink()
'''
        with tempfile.TemporaryFile() as output:
            processes = [self.p.spawn([sys.executable, '-c', worker], stdout=output) for _ in range(12)]
            codes = [proc.wait(timeout=30) for proc in processes]
            if any(codes):
                output.seek(0)
                self.fail(output.read().decode())
        self.assertFalse(list(self.root.glob('claimed-*')))
        self.assertEqual(self.status()['slots'], [])
