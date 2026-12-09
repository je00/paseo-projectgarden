"""Offline Windows adapter cases for which the standard library lacks resource."""
import os
from pathlib import Path
import runpy
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'src'))
from pgtool import health_runner as R, oscompat as OS  # noqa: E402


class WindowsAdapters(unittest.TestCase):
    def test_python_keeps_observations_without_resource(self):
        with tempfile.TemporaryDirectory() as temp, patch.dict(sys.modules, {'resource': None}), \
                patch.dict(os.environ, PG_HEALTH_DIR=temp, PG_HEALTH_ROOT=str(Path(__file__).parent)), \
                patch.object(sys, 'addaudithook'):
            recorder = runpy.run_path(str(R.ADAPTERS / 'pg_record.py'))['Recorder']('unittest')
            recorder.seen('item', self.test_python_keeps_observations_without_resource, 'id')
            with recorder.span('item'):
                recorder.audit('subprocess.Popen', ())
            recorder.failed.add('item')
            recorder.complete = True
            recorder.dump()
            data, twice, failed, complete = R.fragments(Path(temp), 'unittest')
            self.assertEqual(data['executed'], {'item': 1})
            self.assertEqual(data['spawns'], {'item': 1})
            self.assertIn('item', data['wall'])
            self.assertFalse(data['cpu'] or twice)
            self.assertEqual(failed, ['item'])
            self.assertTrue(complete)

    def test_go_runs_windows_test_binary_with_no_resource(self):
        argv = ['go_exec.py', r'C:\build with spaces\demo.test.exe', '-test.v']
        with tempfile.TemporaryDirectory() as temp, patch.dict(sys.modules, {'resource': None}), \
                patch.dict(os.environ, PG_HEALTH_DIR=temp, PG_HEALTH_ROOT=os.getcwd()), patch.object(sys, 'argv', argv), \
                patch.object(subprocess, 'run', return_value=subprocess.CompletedProcess(argv[1:], 7)) as run:
            with self.assertRaises(SystemExit) as result:
                runpy.run_path(str(R.ADAPTERS / 'go_exec.py'), run_name='__main__')
            self.assertEqual(result.exception.code, 7)
            run.assert_called_once_with(argv[1:])
            data, _, failed, _ = R.fragments(Path(temp), 'go')
            self.assertEqual(failed, ['.::(package)'])
            self.assertEqual(data['executed'], {'.::(package)': 1})
            self.assertIn('.::(package)', data['wall'])
            self.assertFalse(data['cpu'])

    def test_go_windows_exec_uses_native_python_with_adapter_path_out_of_band(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(OS, 'WINDOWS', True):
            wrapper_dir = Path(directory) / "profile's home"
            wrapper_dir.mkdir()
            env = R.environment(directory, {'runner': 'go'}, wrapper_dir, None, 42, {'GOFLAGS': '-vet=off'})
            self.assertEqual(list(wrapper_dir.iterdir()), [])
            self.assertEqual(env['PATH'].split(os.pathsep)[0], str(Path(sys.executable).parent))
            self.assertEqual(env['PG_HEALTH_GO_EXEC'], str(R.ADAPTERS / 'go_exec.py'))
            self.assertIn('-vet=off -count=1 -shuffle=42', env['GOFLAGS'])
            self.assertIn(f'"-exec={Path(sys.executable).name} -I -c ', env['GOFLAGS'])
