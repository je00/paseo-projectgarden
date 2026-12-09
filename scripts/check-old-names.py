"""Keep retired branding out of tracked files and paths."""
import os
from pathlib import Path
import re
import subprocess

ROOT = Path(__file__).resolve().parents[1]
OLD_NAME = re.compile(r'gover' r'nance|\u6cbb\u7406|\u82b1\u5703', re.IGNORECASE)
HISTORICAL_VERSION = re.compile(r'^- (?:[1-9]|[1-5]\d|6[0-3])(?:[：:（])')
HISTORY = {
    'docs/adr/0027-projectgarden-brand-and-hard-cut.md',
}


def main():
    tracked = subprocess.check_output(['git', 'ls-files', '-z'], cwd=ROOT)
    problems = []
    for name in map(os.fsdecode, filter(None, dict.fromkeys(tracked.split(b'\0')))):
        if OLD_NAME.search(name):
            problems.append(f'{name}: filename contains retired branding')
        path = ROOT / name
        if name in HISTORY or not path.is_file():
            continue
        for number, line in enumerate(path.read_text(encoding='utf-8', errors='replace').splitlines(), 1):
            if name == 'spec/README.md' and HISTORICAL_VERSION.match(line):
                continue
            if name == 'GLOSSARY.md' and line.startswith('_Avoid_:'):
                continue
            if OLD_NAME.search(line):
                problems.append(f'{name}:{number}: {line}')
    if problems:
        raise SystemExit('Retired branding:\n' + '\n'.join(problems))


if __name__ == '__main__':
    main()
