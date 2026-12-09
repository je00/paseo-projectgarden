"""The filesystem and process boundary used by pgtool's platform-neutral modules."""
import ast
import ctypes
import os
from pathlib import Path
import struct
import subprocess
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'src'))
from pgtool import health_runner, quota  # noqa: E402
from pgtool import oscompat as OS  # noqa: E402
from pgtool import oscompat_win as WIN  # noqa: E402


class CompatibilityBoundary(unittest.TestCase):
    def test_unix_only_calls_stay_behind_the_adapter(self):
        root = Path(OS.__file__).parent
        attributes = {'O_DIRECTORY', 'O_NOFOLLOW', 'fwalk', 'getsid', 'killpg', 'pwrite', 'SIGHUP', 'SIGKILL'}
        keywords = {'dir_fd', 'dst_dir_fd', 'start_new_session', 'pass_fds'}
        violations = []
        for path in sorted(root.glob('*.py')):
            if path.stem in {'oscompat', 'oscompat_win'}:
                continue
            for node in ast.walk(ast.parse(path.read_text(encoding='utf-8'))):
                if (isinstance(node, ast.Attribute) and node.attr in attributes
                        or isinstance(node, ast.keyword) and node.arg in keywords
                        or isinstance(node, ast.ImportFrom) and any(alias.name == 'oscompat_win' for alias in node.names)
                        or isinstance(node, ast.Import) and any(alias.name in {'fcntl', 'resource'} for alias in node.names)):
                    violations.append(f'{path.name}:{node.lineno}')
        self.assertEqual(violations, [])


class FileCompatibility(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name).resolve()

    def test_shared_and_exclusive_locks_leave_metadata_readable(self):
        path = self.root / 'lock'
        with OS.open_lock(path, binary=True) as writer, OS.open_lock(path, write=False, binary=True) as reader:
            OS.lock_file(writer, shared=True)
            OS.lock_file(reader, shared=True, blocking=False)
            with OS.open_lock(path, binary=True) as other, self.assertRaises(BlockingIOError):
                OS.lock_file(other, blocking=False)
        with OS.open_lock(path, binary=True) as writer:
            OS.lock_file(writer)
            OS.write_at_start(writer, b'holder\n')
            self.assertEqual(path.read_bytes(), b'holder\n')
            with OS.open_lock(path, write=False) as reader, self.assertRaises(BlockingIOError):
                OS.lock_file(reader, shared=True, blocking=False)

    def test_walk_and_read_reject_links_and_leave_directory_unchanged(self):
        tree = self.root / 'tree'
        tree.mkdir()
        outside = self.root / 'outside'
        outside.mkdir()
        (outside / 'private').write_bytes(b'outside')
        (tree / 'local').write_bytes(b'inside')
        try:
            (tree / 'other').symlink_to(outside, target_is_directory=True)
            (tree / 'link').symlink_to(outside / 'private')
        except OSError as error:
            if OS.WINDOWS and error.winerror == 1314:
                self.skipTest('Creating symlinks requires Developer Mode or administrator privileges')
            raise
        with OS.directory_lock(tree):
            with OS.open_directory(tree) as folder:
                rows = [(parts, dirs, sorted(names)) for parts, dirs, names, _ in OS.walk(folder)]
                self.assertEqual(rows, [((), [], ['link', 'local', 'other'])])
                with self.assertRaises(OSError):
                    folder.open_read('link')
                with self.assertRaises(OSError), folder.child('other'):
                    self.fail('walk opened a linked directory')
        self.assertEqual(sorted(p.name for p in tree.iterdir()), ['link', 'local', 'other'])

    def test_replace_retries_a_windows_reader_and_publishes_the_whole_file(self):
        target, staged = self.root / 'target', self.root / 'staged'
        target.write_bytes(b'old')
        staged.write_bytes(b'new')
        error = PermissionError('Windows sharing violation')
        error.winerror = 32
        actual_replace = OS.os.replace

        def replace_once(source, destination):
            if call.call_count == 1:
                raise error
            return actual_replace(source, destination)

        with patch.object(OS, 'WINDOWS', True), patch.object(OS.time, 'sleep'), \
                patch.object(OS.os, 'replace', side_effect=replace_once) as call:
            OS.replace(staged, target)
        self.assertEqual(target.read_bytes(), b'new')
        self.assertFalse(staged.exists())


class WindowsCompatibility(unittest.TestCase):
    def setUp(self):
        adapter = patch.object(OS, 'win', WIN)
        adapter.start()
        self.addCleanup(adapter.stop)

    def test_byte_lock_flags_and_contention(self):
        for shared, blocking, flags in ((False, True, 2), (True, False, 1), (False, False, 3), (True, True, 0)):
            with self.subTest(shared=shared, blocking=blocking), patch.object(OS, 'WINDOWS', True), \
                    patch.object(WIN, 'file_handle', return_value=23), patch.object(WIN, 'api') as api:
                OS.lock_file(7, shared=shared, blocking=blocking)
                self.assertEqual(api.call_args.args[0], 'LockFileEx')
                handle, actual, reserved, size, high, offset = api.return_value.call_args.args
                self.assertEqual((handle, actual, reserved, size, high), (23, flags, 0, 1, 0))
                self.assertGreater(offset._obj.OffsetHigh, 0)
                error = OSError('Windows reports ERROR_LOCK_VIOLATION for contention')
                error.winerror = 33
                with patch.object(WIN, 'last_error', return_value=error):
                    api.return_value.return_value = 0
                    with self.assertRaises(BlockingIOError):
                        OS.lock_file(7, blocking=False)

    def test_windows_job_routes_wait_usage_and_termination_through_one_handle(self):
        options = {'cwd': 'test', 'stdout': subprocess.DEVNULL}
        with patch.object(OS, 'WINDOWS', True), patch.object(WIN, 'Job') as job:
            proc = job.return_value
            proc.pid = 123
            proc.wait.return_value = 7
            proc.cpu_times.return_value = (0.2, 0.1)
            with OS.process_tree(['command'], **options) as tree:
                self.assertEqual(tree.pid, 123)
                self.assertEqual(tree.wait(timeout=2), 7)
                self.assertEqual(tree.cpu_times(), (0.2, 0.1))
                tree.terminate(force=True)
            job.assert_called_once_with(['command'], **options)
            proc.terminate.assert_called_once()
            proc.close.assert_called_once()

    def test_job_attaches_before_resuming_and_reaps_a_failed_start(self):
        for attach in (True, False):
            trace = Mock()
            trace.native.CreateProcess.return_value = (10, 11, 12, 13)
            trace.native.DuplicateHandle.side_effect = (21, 22)
            trace.native.WaitForSingleObject.side_effect = (WIN.WAIT_TIMEOUT, WIN.WAIT_OBJECT_0) if not attach else None
            trace.native.WaitForSingleObject.return_value = WIN.WAIT_OBJECT_0
            trace.native.GetExitCodeProcess.return_value = 1
            trace.CreateJobObjectW.return_value = 8
            trace.AssignProcessToJobObject.return_value = attach
            trace.ResumeThread.return_value = 1

            def api(name, *_):
                return getattr(trace, name)

            with self.subTest(attach=attach), patch.dict(sys.modules, _winapi=trace.native), \
                    patch.object(WIN, 'api', api), patch.object(WIN, 'last_error', return_value=OSError('assign')), \
                    patch.object(subprocess, 'STARTUPINFO', SimpleNamespace, create=True), \
                    patch.object(subprocess, 'STARTF_USESTDHANDLES', 0x100, create=True), \
                    patch.object(subprocess, 'CREATE_NEW_PROCESS_GROUP', 0x200, create=True):
                if attach:
                    proc = WIN.Job(['command'], stderr=subprocess.STDOUT)
                    self.assertEqual(proc.wait(0), 1)
                    proc.close()
                else:
                    with self.assertRaisesRegex(OSError, 'assign'):
                        WIN.Job(['command'], stderr=subprocess.STDOUT)
            names = [call[0] for call in trace.mock_calls]
            created = trace.native.CreateProcess.call_args.args
            self.assertTrue(created[5] & WIN.CREATE_SUSPENDED)
            self.assertEqual(created[-1].lpAttributeList['handle_list'], [21, 22])
            self.assertLess(names.index('native.CreateProcess'), names.index('AssignProcessToJobObject'))
            if attach:
                self.assertLess(names.index('AssignProcessToJobObject'), names.index('ResumeThread'))
            else:
                self.assertNotIn('ResumeThread', names)
                trace.native.TerminateProcess.assert_called_once_with(10, 1)
            for handle in (8, 10, 11, 21, 22):
                trace.CloseHandle.assert_any_call(handle)

    def test_health_observes_job_cpu_without_posix_load(self):
        ticks = iter([(20_000_000, 40_000_000, 10_000_000), (30_000_000, 65_000_000, 20_000_000)])

        def system_times(*values):
            for pointer, total in zip(values, next(ticks)):
                pointer._obj.dwLowDateTime = total
            return True

        bindings = Mock(GetSystemTimes=system_times, GetActiveProcessorGroupCount=lambda: 1)
        with patch.object(OS, 'WINDOWS', True), patch.object(WIN, 'api', lambda name, *_: getattr(bindings, name)), \
                patch.object(WIN.Job, 'wait', return_value=7), patch.object(WIN.Job, 'close'), \
                patch.object(WIN.Job, '__init__', return_value=None), \
                patch.object(WIN.Job, 'args', 'command', create=True), patch.object(WIN.Job, 'pid', 123, create=True), \
                patch.object(WIN.Job, 'job', 42, create=True), \
                patch.object(health_runner.time, 'monotonic', side_effect=[10, 11]), \
                patch.dict(OS.os.environ, {'PG_HEALTH_CPUS': '4'}, clear=True):
            def account(handle, kind, info, *_):
                self.assertEqual((handle, kind), (42, WIN.JOB_BASIC_ACCOUNTING))
                info._obj.user, info._obj.kernel = 12_500_000, 2_500_000
                return True
            bindings.QueryInformationJobObject = account
            code, cpu, observation = health_runner.observe('command', '.', {}, True)
        self.assertEqual((code, cpu), (7, 1.5))
        self.assertNotIn('load', observation)
        record = health_runner.T.from_json(dict(observation, times={'suite': {}}, cpu_totals={'suite': cpu}))
        self.assertEqual(record['cpu_totals'], {'suite': 1.5})
        self.assertEqual(record['others'], 1.0)

    def test_windows_quota_uses_physical_cores_and_falls_back_to_logical(self):
        topology = struct.pack('<II', 0, 16) + bytes(8) + struct.pack('<II', 0, 24) + bytes(16)

        def topology_api(_relation, buffer, size):
            size._obj.value = len(topology)
            if buffer is None:
                return False
            buffer.raw = topology
            return True

        bindings = Mock(GetLogicalProcessorInformationEx=topology_api, GetActiveProcessorCount=lambda _group: 6)
        with patch.object(OS, 'WINDOWS', True), patch.object(WIN, 'api', lambda name, *_: getattr(bindings, name)), \
                patch.dict(os.environ, {}, clear=True), patch.object(os, 'cpu_count', return_value=None):
            quota._hardware_cores.cache_clear()
            self.addCleanup(quota._hardware_cores.cache_clear)
            self.assertEqual(health_runner.T.cpus_now(), 6)
            self.assertEqual(quota.default_limit(), 2)
            bindings.GetLogicalProcessorInformationEx = lambda *_: False
            quota._hardware_cores.cache_clear()
            self.assertEqual(quota.default_limit(), 6)

    def test_windows_host_cpu_includes_each_processor_group(self):
        masks = (0b10, 0b110)
        group_bytes = b''.join(bytes(40) + mask.to_bytes(ctypes.sizeof(ctypes.c_size_t), 'little') for mask in masks)
        topology = struct.pack('<IIHH20x', 4, 32 + len(group_bytes), 2, 2) + group_bytes
        visited = []

        def topology_api(relation, buffer, size):
            self.assertEqual(relation, 4)
            size._obj.value = len(topology)
            if buffer is None:
                return False
            buffer.raw = topology
            return True

        def set_affinity(thread, affinity, _previous):
            self.assertEqual(thread, 9)
            visited.append((affinity._obj.group, affinity._obj.mask))
            return True

        def system_times(*values):
            group = visited[-1][0] if visited else 0
            for pointer, seconds in zip(values, (8, 10 + group, 3 + group)):
                pointer._obj.dwLowDateTime = 10_000_000 * seconds
            return True

        bindings = Mock(GetSystemTimes=system_times, GetActiveProcessorGroupCount=lambda: 2,
                        GetActiveProcessorCount=lambda _group: 96, GetLogicalProcessorInformationEx=topology_api,
                        GetCurrentThread=lambda: 9, SetThreadGroupAffinity=set_affinity)
        with patch.object(OS, 'WINDOWS', True), patch.object(WIN, 'api', lambda name, *_: getattr(bindings, name)):
            counters = health_runner.T.cpu_counters()
        self.assertEqual(visited, list(enumerate(masks)))
        self.assertEqual(counters, ((70_000_000, 50_000_000), 2 ** 64, 10_000_000))
