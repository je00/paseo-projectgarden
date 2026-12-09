"""Native Windows smoke coverage runnable without the POSIX Git test harness."""
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'src'))
from pgtool import toolchain, uninstall  # noqa: E402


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
                self.assertFalse(uninstall.plan_uninstall().apply()['failed'])
                self.assertFalse(script.exists() or batch.exists())
                self.assertTrue(all((skills / name / 'SKILL.md').is_file() for name in toolchain.SKILLS))
