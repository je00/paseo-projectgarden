"""Native Windows smoke coverage runnable without the POSIX Git test harness."""
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'src'))
from pgtool import toolchain  # noqa: E402


class DirectoryCreation(unittest.TestCase):
    def test_existing_parent_reported_as_access_denied(self):
        # Windows raises PermissionError instead of FileExistsError when asked to create a drive root.
        real_mkdir = Path.mkdir

        def mkdir(folder, *args, **kwargs):
            if folder.exists():
                raise PermissionError(5, 'Access is denied', str(folder))
            return real_mkdir(folder, *args, **kwargs)

        with TemporaryDirectory() as directory:
            target = Path(directory).resolve() / 'home' / '.local' / 'bin'
            record = {'created_dirs': []}
            with patch.object(Path, 'mkdir', mkdir):
                toolchain.make_directory(target, record)
            self.assertTrue(target.is_dir())
            self.assertEqual(record['created_dirs'], [str(target.parents[1]), str(target.parent), str(target)])


class CmdLauncher(unittest.TestCase):
    def test_exits_on_the_line_that_runs_pg(self):
        # `pg uninstall` deletes the running pg.cmd, so cmd.exe must not read another line after Python returns.
        lines = toolchain.launcher_text(Path('pg.cmd')).rstrip('\r\n').split('\r\n')
        # -I ignores PYTHONUTF8, so UTF-8 mode is set on the command line for piped output with any code page.
        self.assertIn(' -X utf8 -I -c ', lines[-1])
        self.assertTrue(lines[-1].startswith('(goto) 2>nul & '), lines[-1])


@unittest.skipUnless(os.name == 'nt', 'Requires Windows cmd.exe')
class NativeWindowsToolchain(unittest.TestCase):
    def test_cmd_launcher_and_uninstall_with_a_non_ascii_home(self):
        with TemporaryDirectory() as directory:
            root = Path(directory).resolve()
            home = root / '测试 home %'
            home.mkdir()
            skills = root / 'skills'
            for name in toolchain.SKILLS:
                page = skills / name / 'SKILL.md'
                page.parent.mkdir(parents=True)
                page.write_text(name, encoding='utf-8')
            path = os.pathsep.join((str(Path(sys.executable).parent), os.environ.get('PATH', os.defpath)))
            with patch.dict(os.environ, HOME=str(home), USERPROFILE=str(home), PASEO_HOME=str(home / 'paseo'), PATH=path):
                toolchain.install(skills, first=True)
                script, batch = toolchain.launcher_paths()
                result = subprocess.run([str(batch), '--version'], capture_output=True, check=True, text=True)
                self.assertIn('pg ', result.stdout)
                self.assertEqual(subprocess.run([str(batch), '--no-such-option'], capture_output=True).returncode, 2)
                # Uninstalling through the launcher removes pg.cmd while cmd.exe is still running it.
                result = subprocess.run([str(batch), 'uninstall', '--yes'], capture_output=True, text=True)
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertFalse(script.exists() or batch.exists())
                self.assertTrue(all((skills / name / 'SKILL.md').is_file() for name in toolchain.SKILLS))
