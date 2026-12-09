"""Run pgtool tests and check for leftover temp directories or processes after exit (including atexit cleanup)."""
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory


def main():
    root = Path(__file__).resolve().parents[1]
    command = [sys.executable, str(root / 'scripts/tests.py')]
    with TemporaryDirectory(prefix='pg-test-made-') as temp:
        made = Path(temp, 'made')
        status = subprocess.call([*command, '--made', str(made), *sys.argv[1:]], cwd=root)
        if made.exists():
            checked = subprocess.call([*command, '--left', made.read_text(encoding='utf-8')], cwd=root)
            return status or checked
        return status


if __name__ == '__main__':
    sys.exit(main())
