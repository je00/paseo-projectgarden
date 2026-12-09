# -*- coding: utf-8 -*-
"""测试失败或被中断时，收掉测试进程起的进程和 pgtest- 临时目录。

另起一个 Python 跑小测试，外面等它退出再查。外层给里层单独的 TMPDIR。
"""
import json
import os
from pathlib import Path
import signal
import subprocess
import sys
import textwrap
import time
import unittest

from harness import CACHE, Project, SRC, alive, procs_with, wait_for

HERE = os.path.dirname(os.path.abspath(__file__))
TESTS_PY = os.path.normpath(os.path.join(HERE, '..', '..', '..', 'scripts', 'tests.py'))

INNER = textwrap.dedent('''\
    import json, os, signal, sys, unittest
    sys.path.insert(0, %(tests)r)
    from harness import Project

    # 非交互 shell 从后台起测试时可能忽略 SIGINT，恢复 Ctrl-C 的默认 Python 处理。
    signal.signal(signal.SIGINT, signal.default_int_handler)

    class T(unittest.TestCase):
        def setUp(self):
            self.p = Project()
            self.proc = self.p.spawn([sys.executable, "-c", "import signal; signal.pause()"])
            ready = %(rec)r
            with open(ready + '.tmp', 'w') as f:
                json.dump({'tmp': self.p.tmp, 'pid': self.proc.pid}, f)
            os.replace(ready + '.tmp', ready)
            %(setup_tail)s

        def tearDown(self):
            self.p.close()

        def test_it(self):
            %(body)s
    ''')


class Base(unittest.TestCase):
    def setUp(self):
        self.p = Project()
        self.addCleanup(self.p.close)
        self.addCleanup(self.kill_leftovers)            # 先跑：没收干净的（修好以前）在这里收，不留给本机
        self.inner_tmp = os.path.join(self.p.tmp, 't')  # 里面那层的 TMPDIR
        os.makedirs(self.inner_tmp)
        self.rec = os.path.join(self.p.tmp, 'rec.json')

    def kill_leftovers(self):
        for pid, _ in procs_with(self.p.tmp):
            try:
                os.kill(pid, signal.SIGKILL)
            except OSError:
                pass

    def env(self, **kw):
        e = dict(self.p.env, TMPDIR=self.inner_tmp, PYTHONPATH=HERE, **kw)
        for k in ('PG_CONFIG', 'PG_PUSH_REASON'):
            e.pop(k, None)
        return e

    def spawn(self, cmd, cwd=None, **kw):
        out = open(os.path.join(self.p.tmp, 'inner.log'), 'a')
        proc = subprocess.Popen(cmd, cwd=cwd or self.p.tmp, env=self.env(**kw), stdout=out, stderr=subprocess.STDOUT,
                                start_new_session=True)
        out.close()
        self.addCleanup(lambda: proc.poll() is None and proc.kill())
        return proc

    def log(self):
        try:
            with open(os.path.join(self.p.tmp, 'inner.log'), encoding='utf-8', errors='replace') as f:
                return f.read()[-3000:]
        except OSError:
            return ''

    def record(self):
        wait_for(lambda: os.path.exists(self.rec), secs=40, what='里面那层起后台进程，写完进程号')
        with open(self.rec) as f:
            return json.load(f)

    def inner(self, body='raise RuntimeError("故意的")', setup_tail='pass', name='test_inner'):
        d = os.path.join(self.p.tmp, 'inner')
        os.makedirs(d, exist_ok=True)
        with open(os.path.join(d, name + '.py'), 'w', encoding='utf-8') as f:
            f.write(INNER % {'tests': HERE, 'rec': self.rec, 'setup_tail': setup_tail, 'body': body})
        return self.spawn([sys.executable, '-m', 'unittest', name], cwd=d)

    def assert_gone(self, rec):
        self.assertFalse(alive(rec['pid']), self.log())
        self.assertFalse(os.path.exists(rec['tmp']), self.log())


class Fails(Base):
    """测试失败、出错后收掉后台进程和临时目录。"""

    def test_测试体抛异常(self):
        proc = self.inner()
        rec = self.record()
        proc.wait(60)
        self.assertNotEqual(proc.returncode, 0)          # 里面那条确实出错了
        self.assert_gone(rec)

    def test_setUp_起了后台进程以后抛异常_tearDown_不跑(self):
        proc = self.inner(setup_tail='raise RuntimeError("setUp 出错")', body='pass')
        rec = self.record()
        proc.wait(60)
        self.assertNotEqual(proc.returncode, 0)
        self.assert_gone(rec)


class Interrupted(Base):
    """Ctrl-C（SIGINT）、超时被杀（SIGTERM）也照样收。"""

    def test_Ctrl_C_和_SIGTERM(self):
        for sig in (signal.SIGINT, signal.SIGTERM):
            with self.subTest(sig=sig.name):
                if os.path.exists(self.rec):
                    os.remove(self.rec)
                proc = self.inner(body='while True: signal.pause()', name='test_inner_%s' % sig.name.lower())
                rec = self.record()
                proc.send_signal(sig)
                wait_for(lambda: proc.poll() is not None, secs=30, what=f'收到 {sig.name} 的测试进程退出')
                self.assertNotEqual(proc.returncode, 0, self.log())
                self.assert_gone(rec)

class Sweep(unittest.TestCase):
    """被杀没删成的目录，下一趟测试（导入 harness 时）清掉：只清 pgtest- 开头的；
    名字里带起它的测试进程号的，进程没了就清；老样子不带进程号的，一小时没动过才清；正在跑的另一套测试的不清。"""

    def test_清上一趟留下的(self):
        p = Project()
        self.addCleanup(p.close)
        tmp = os.path.join(p.tmp, 't')
        dead = subprocess.Popen(['true'])
        dead.wait()
        old = time.time() - 2 * 3600
        made = {}
        for name, age in (('pgtest-abc123', old), ('pgtest-new456', None), ('pgtest-%d-live' % os.getpid(), old),
                          ('pgtest-%d-dead' % dead.pid, None), ('other-old', old)):
            d = made[name] = os.path.join(tmp, name)
            os.makedirs(os.path.join(d, 'home', 'x'))
            if age:
                for q in (os.path.join(d, 'home', 'x'), os.path.join(d, 'home'), d):
                    os.utime(q, (age, age))
        r = subprocess.run([sys.executable, '-c', 'import sys; sys.path.insert(0, %r); import harness' % HERE],
                           env=dict(os.environ, TMPDIR=tmp), capture_output=True, text=True, timeout=60)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(sorted(n for n, d in made.items() if os.path.exists(d)),
                         sorted(['pgtest-new456', 'pgtest-%d-live' % os.getpid(), 'other-old']))


@unittest.skipUnless(os.path.exists(TESTS_PY), '不在本仓库里跑（没有 scripts/tests.py）')
class RunCheck(unittest.TestCase):
    """scripts/tests.py 跑完核一遍：有测试没收自己的临时项目，这趟算没过，目录照样删掉。"""

    def test_每个测试文件能独立导入(self):
        p = Project()
        self.addCleanup(p.close)
        tmp = Path(p.tmp, 'imports')
        tmp.mkdir()
        # 每个子进程从只加载了标准库的同一个解释器起步。
        source = """\
import importlib, os, sys, unittest.mock

failed = False
for module in sys.argv[1:]:
    pid = os.fork()
    if pid == 0:
        importlib.import_module(module)
        sys.exit(0)
    _, status = os.waitpid(pid, 0)
    if status:
        print(f'{module} 导入失败', file=sys.stderr)
        failed = True
sys.exit(int(failed))
"""
        modules = sorted(file.stem for file in Path(HERE).glob('test_*.py'))
        p.run([sys.executable, '-E', '-S', '-X', f'pycache_prefix={CACHE / "tests-import-pycache"}',
               '-c', source, *modules], cwd=HERE, env={'TMPDIR': str(tmp)}, check=True)

    def test_按类分份_串行和点名照旧(self):
        p = Project()
        self.addCleanup(p.close)
        root = Path(p.tmp, 'runner')
        script = root / 'scripts/tests.py'
        tests = root / 'tools/pgtool/tests'
        tmp = root / 'tmp'
        for folder in (script.parent, tests, tmp):
            folder.mkdir(parents=True)
        script.write_bytes(Path(TESTS_PY).read_bytes())
        (tests / 'harness.py').symlink_to(Path(HERE, 'harness.py'))
        (tests.parent / 'src').symlink_to(SRC, target_is_directory=True)
        pids = root / 'pids'
        (tests / 'test_sample.py').write_text(textwrap.dedent(f'''\
            import os, unittest
            def record(cls):
                with open({str(pids)!r}, 'a') as f:
                    print(cls, os.getpid(), file=f)
            class A(unittest.TestCase):
                def test_1(self): record('A')
                def test_2(self): record('A')
            class B(unittest.TestCase):
                def test_1(self): record('B')
            '''), encoding='utf-8')
        out, made = root / 'times.json', root / 'made'
        for args, classes, jobs in ((['--jobs', '2'], {'A', 'B'}, 2), (['--jobs', '1'], {'A', 'B'}, 1),
                                    (['--jobs', '2', 'test_sample.A'], {'A'}, 1)):
            with self.subTest(args=args):
                pids.write_text('', encoding='utf-8')
                result = p.run([sys.executable, str(script), '--out', str(out), '--made', str(made), *args],
                               env={'TMPDIR': str(tmp)})
                self.assertEqual(result.returncode, 0, result.stderr)
                seen = {}
                for line in pids.read_text(encoding='utf-8').splitlines():
                    cls, pid = line.split()
                    seen.setdefault(cls, []).append(pid)
                self.assertEqual(set(seen), classes)
                self.assertEqual(seen['A'], [seen['A'][0]] * 2)
                prefixes = {str(tmp / f'pgtest-{group[0]}-') for group in seen.values()}
                self.assertEqual(len(prefixes), jobs)
                self.assertCountEqual(made.read_text(encoding='utf-8').splitlines(), prefixes)
                timing = json.loads(out.read_text(encoding='utf-8'))
                items = {f'tools/pgtool/tests/test_sample.py::{cls}' for cls in classes}
                self.assertEqual(set(timing['times']['classes']), items)
                self.assertEqual(set(timing['cpu']['classes']), items)
                self.assertFalse(timing['overlap'])

    def test_没收临时项目_算没过(self):
        p = Project()
        self.addCleanup(p.close)
        d, tmp = os.path.join(p.tmp, 'inner'), os.path.join(p.tmp, 't')
        os.makedirs(d)
        os.makedirs(tmp)
        with open(os.path.join(d, 'test_forgot.py'), 'w', encoding='utf-8') as f:
            f.write('import sys, unittest\nsys.path.insert(0, %r)\nfrom harness import Project\n\n'
                    'class T(unittest.TestCase):\n    def test_x(self):\n        Project()\n' % HERE)
        r = subprocess.run([sys.executable, TESTS_PY, 'test_forgot'], env=dict(os.environ, TMPDIR=tmp, HOME=p.home,
                           PYTHONPATH=d), capture_output=True, text=True, timeout=120)
        self.assertNotEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertIn('Unclosed temporary project', r.stderr)
        self.assertEqual([n for n in os.listdir(tmp) if n.startswith('pgtest-')], [])

    def test_进程退出以后再核_留下的目录算没过(self):
        """--left 自己导入 harness 时会清掉进程号已死的目录：清掉的这趟的也得报出来，不能先清了再说没留。"""
        p = Project()
        self.addCleanup(p.close)
        tmp = os.path.join(p.tmp, 't')
        prefixes = []
        for _ in range(2):
            dead = subprocess.Popen(['true'])
            dead.wait()
            prefix = os.path.join(tmp, 'pgtest-%d-' % dead.pid)
            os.makedirs(os.path.join(prefix + 'abc', 'home'))
            prefixes.append(prefix)
        r = subprocess.run([sys.executable, TESTS_PY, '--left', '\n'.join(prefixes)],
                           env=dict(os.environ, TMPDIR=tmp, HOME=p.home), capture_output=True, text=True, timeout=60)
        self.assertEqual(r.returncode, 1, r.stdout + r.stderr)
        for prefix in prefixes:
            self.assertIn(prefix + 'abc', r.stderr)


if __name__ == '__main__':
    unittest.main()
