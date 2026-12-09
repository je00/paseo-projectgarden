# -*- coding: utf-8 -*-
"""用替身验证开发安装和托管工具链的所有权检查。"""
from pathlib import Path
import unittest

from harness import Project

INSTALL = Path(__file__).resolve().parents[3] / 'install.sh'


class Install(unittest.TestCase):
    def setUp(self):
        self.p = p = Project()
        self.addCleanup(p.close)
        self.calls = Path(p.home, 'paseo-calls')
        p.stub_script('uv', '''
[ "$1 $2 $3" = "tool install --reinstall" ] || exit 2
mkdir -p "$HOME/.local/bin"
cat > "$HOME/.local/bin/pg" <<'PG'
#!/bin/sh
printf '%s\n' "$*" >> "$HOME/pg-calls"
PG
chmod +x "$HOME/.local/bin/pg"''')
        p.stub_script('paseo', '''
printf '%s\n' "$*" >> "$HOME/paseo-calls"
case "$*" in
  "plugin ls --json")
    if [ -f "$HOME/paseo-installed" ]; then echo '[{"id":"projectgarden"}]'; else echo '[]'; fi ;;
  "plugin install "*) touch "$HOME/paseo-installed" ;;
  "plugin reload projectgarden") test -f "$HOME/paseo-installed" ;;
  *) exit 2 ;;
esac''')

    def test_安装插件并在重跑时按新标识重载(self):
        p = self.p
        p.run([str(INSTALL)], check=True)
        p.run([str(INSTALL)], check=True)
        plugin = INSTALL.parent / 'tools/paseo-plugin'
        self.assertEqual(self.calls.read_text().splitlines(),
                         ['plugin ls --json', f'plugin install {plugin}', 'plugin ls --json',
                          'plugin reload projectgarden'])
        self.assertEqual(Path(p.home, 'pg-calls').read_text().splitlines(), ['--version', '--version'])
        for directory in ('.claude/skills', '.agents/skills'):
            link = Path(p.home, directory, 'projectgarden-rules')
            self.assertTrue(link.is_symlink())
            self.assertTrue((link / 'SKILL.md').is_file())

    def test_已有托管启动器时在写入前退出(self):
        p = self.p
        contents = '#!/bin/sh\n# projectgarden：managed pg launcher\n'
        p.write('.local/bin/pg', contents, root=p.home)
        result = p.run([str(INSTALL)])
        self.assertEqual(result.returncode, 1)
        self.assertIn('Paseo manages', result.stderr)
        self.assertEqual(Path(p.home, '.local/bin/pg').read_text(), contents)
        self.assertFalse(self.calls.exists())
