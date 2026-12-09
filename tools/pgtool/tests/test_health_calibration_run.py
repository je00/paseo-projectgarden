# -*- coding: utf-8 -*-
"""机器换算的本机额度、跑法指纹和执行边界。"""
import fcntl
import json
import os
from pathlib import Path
import shlex
import subprocess
import sys
import unittest
from unittest.mock import patch

from harness import Project, SRC, wait_for

sys.path.insert(0, SRC)
from pgtool import health_runner as R, quota as Q  # noqa: E402


def suite(runner, run):
    return {'name': 'unit', 'runner': runner, 'run': run}


class CalibrationRun(unittest.TestCase):
    def setUp(self):
        self.p = Project()
        self.addCleanup(self.p.close)
        env = patch.dict(os.environ, self.p.env, clear=True)
        env.start()
        self.addCleanup(env.stop)
        self.machine = self.p.data_path('config', 'machine.json')
        self.slots = self.p.data_path('machine', 'quota')
        self.slots.mkdir(parents=True)

    def quota(self, value):
        self.machine.parent.mkdir(parents=True, exist_ok=True)
        self.machine.write_text(json.dumps({'quota': value}), encoding='utf-8')

    def test_配额现读_未设置用默认核数(self):
        os.environ['PG_HEALTH_CPUS'] = '5'
        self.assertEqual(Q.limit(), 5)
        self.quota(2)
        self.assertEqual(Q.limit(), 2)
        self.quota(True)
        self.assertEqual(Q.limit(), 5)

    def test_领到全部份_分配短锁立刻放_份文件留着(self):
        self.quota(2)
        with Q.reserve(full=True, wait=False) as grant:
            self.assertEqual(grant.jobs, 2)
            for name in ('slot-1', 'slot-2'):
                with (self.slots / name).open() as slot:
                    self.assertEqual(slot.read().split(), [str(os.getpid()), '0'])
                    with self.assertRaises(BlockingIOError):
                        fcntl.flock(slot, fcntl.LOCK_EX | fcntl.LOCK_NB)
            with (self.slots / 'take.lock').open() as mutex:
                fcntl.flock(mutex, fcntl.LOCK_EX | fcntl.LOCK_NB)
        with (self.slots / 'slot-2').open() as slot:
            fcntl.flock(slot, fcntl.LOCK_EX | fcntl.LOCK_NB)

    def test_低编号_降额度后高编号_超领_短锁任一占用都不量(self):
        self.quota(2)
        for name in ('slot-2', 'slot-9', 'over-1', 'take.lock'):
            with self.subTest(name=name), (self.slots / name).open('a') as busy:
                fcntl.flock(busy, fcntl.LOCK_EX | fcntl.LOCK_NB)
                with Q.reserve(full=True, wait=False) as grant:
                    self.assertIsNone(grant)
                    with (self.slots / 'slot-1').open('a') as free:
                        fcntl.flock(free, fcntl.LOCK_EX | fcntl.LOCK_NB)

    def test_指纹取实际命令目录_工具链小版本和配额现读(self):
        self.quota(2)
        self.p.stub_script('go', '[ -f example.go ] && printf "go version %s test\n" "$GOTOOLCHAIN"')
        self.p.write('tools/example.go', 'package example\n')
        Path(self.p.path('tools/go')).symlink_to(Path(self.p.stub, 'go'))
        command = dict(suite('go', 'GOTOOLCHAIN=go1.23.4 ./go test ./...'), dir='tools')
        got = R.fingerprint(self.p.root, command)
        self.assertEqual(got['runtime'], '1.23')
        self.assertEqual(got['runner'], 'go')
        self.assertEqual(got['quota'], 2)
        self.assertTrue(got['cpu'])
        self.assertGreater(got['logical_cores'], 0)
        self.assertIn('perf_cores', got)
        self.assertTrue(got['os'])
        self.quota(3)
        command['run'] = command['run'].replace('go1.23.4', 'go1.24.1')
        current = R.fingerprint(self.p.root, command)
        self.assertEqual(current['runtime'], '1.24')
        self.assertEqual(current['quota'], 3)

    def test_npm_跑法从本地脚本取_Node_小版本(self):
        self.p.stub_script('node', 'printf "v9.8.7\n"')
        self.p.write('pinned/node', '#!/bin/sh\nprintf "v20.12.0\\n"\n', root=self.p.tmp)
        pinned = Path(self.p.tmp, 'pinned/node')
        pinned.chmod(0o755)
        self.p.write('web/package.json', json.dumps({'scripts': {'test': './bin/node --test'}}))
        Path(self.p.path('web/bin')).mkdir()
        Path(self.p.path('web/bin/node')).symlink_to(pinned)
        command = dict(suite('node', 'npm test'), dir='web')
        self.assertEqual(R.fingerprint(self.p.root, command)['runtime'], '20.12')

    def test_指纹查询不启动仓库里的自定义命令(self):
        self.p.write('go', '#!/bin/sh\ntouch launch-marker\nprintf "go version go1.42.0 test\\n"\n')
        Path(self.p.path('go')).chmod(0o755)
        self.assertIsNone(R.fingerprint(self.p.root, suite('go', './go test'))['runtime'])
        self.assertFalse(Path(self.p.path('launch-marker')).exists())

    def test_运行器观察真实解释器_时长记录不带指纹(self):
        self.p.write('test_sample.py', 'import unittest\nclass Sample(unittest.TestCase):\n    def test_it(self): pass\n')
        command = suite('unittest', shlex.quote(sys.executable) + ' -m unittest test_sample')
        got = R.run_once(self.p.root, command, quiet=True)
        self.assertEqual(got.code, 0, got.error)
        self.assertEqual(got.runtime, '%d.%d' % sys.version_info[:2])
        self.assertEqual(R.fingerprint(self.p.root, command)['runtime'], got.runtime)
        self.assertNotIn('runtime', got.record)

    def test_明确传额度才展开并在_Go_跑法上加并行标志(self):
        os.environ['GOFLAGS'] = '-v'
        os.environ.pop('PG_QUOTA_JOBS', None)
        self.quota(2)
        command = suite('go', 'printf "%s / %s / %s\\n" "{jobs}" "$PG_QUOTA_JOBS" "$GOFLAGS"')
        for jobs, expected in ((None, ['{jobs}', '']), (2, ['2', '2'])):
            with self.subTest(jobs=jobs), Path(self.p.tmp, 'test.log').open('w+') as output:
                with Q.reserve(full=True, wait=False) as grant:
                    got = R.run_once(self.p.root, command, output=output, grant=grant if jobs else None, count_slow=False)
                self.assertEqual(got.code, 0, got.error)
                output.seek(0)
                *arguments, goflags = output.read().split(' / ')
                self.assertEqual(arguments, expected)
                self.assertEqual([flag for flag in shlex.split(goflags) if flag.startswith('-p=')],
                                 ['-p=2'] if jobs else [])

    def test_保留_times_产物的重叠标记(self):
        command = suite('times', 'printf \'%s\' \'{"times":{"unit":{"class":1}},"overlap":true}\' > {out}')
        got = R.run_once(self.p.root, command, quiet=True)
        self.assertEqual(got.code, 0, got.error)
        self.assertTrue(got.record.get('overlap'))

    def test_输出合到一起_超时收掉同组子进程(self):
        command = suite('plain', 'sleep 60 & echo "$!" > child.pid; echo started; echo error >&2; wait')
        with Path(self.p.tmp, 'test.log').open('w+') as output:
            got = R.run_once(self.p.root, command, output=output, timeout=1, count_slow=False)
            output.seek(0)
            self.assertEqual(output.read(), 'started\nerror\n')
        self.assertEqual(got.code, 2)
        self.assertIn('timed out', got.error)
        pid = Path(self.p.path('child.pid')).read_text(encoding='utf-8').strip()

        def exited():
            state = subprocess.run(['ps', '-o', 'stat=', '-p', pid], capture_output=True, text=True).stdout.strip()
            return not state or state.startswith('Z')

        wait_for(exited, what='超时的测试子进程退出')
