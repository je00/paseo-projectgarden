"""Prevent retired personal titles from re-entering public code, fixtures, and docs."""
import os
from pathlib import Path
import re
import subprocess

ROOT = Path(__file__).resolve().parents[1]
OLD_TITLE = '\u8001\u677f'
OLD_WORD = 'bo' 'ss'
OLD_TERMS = re.compile(rf'{OLD_TITLE}|(?<![A-Za-z]){OLD_WORD}(?![A-Za-z])', re.IGNORECASE | re.ASCII)

# Legacy allowlist for docs pending i18n; kept empty now that repository docs are English.
PENDING_I18N_DOCS = {}


def main():
    tracked = subprocess.check_output(['git', 'ls-files', '-z'], cwd=ROOT)
    problems = []
    for name in map(os.fsdecode, dict.fromkeys(tracked.split(b'\0'))):
        if not name:
            continue
        if OLD_WORD in name.lower() or OLD_TITLE in name:
            problems.append(f'{name}: filename contains retired title')
        path = ROOT / name
        if not path.exists():
            continue
        text = path.read_text(encoding='utf-8', errors='replace')
        hits = []
        count = 0
        for number, line in enumerate(text.splitlines(), 1):
            terms = OLD_TERMS.findall(line)
            if terms:
                hits.append(number)
                count += len(terms)
        limit = PENDING_I18N_DOCS.get(name, 0)
        if count > limit:
            problems.append(f'{name}: {count} retired title hit(s) (limit {limit}, lines {hits})')
        if limit and path.name == 'SKILL.md':
            fence, _, frontmatter = text.partition('\n')
            if fence == '---':
                header = frontmatter.split('\n---', 1)[0]
                description = re.search(r'^description[ \t]*:.*(?:\n[ \t]+.*)*', header, re.MULTILINE)
                if description and OLD_TERMS.search(description.group()):
                    problems.append(f'{name}: description contains retired title')
    if problems:
        raise SystemExit('Neutral naming check failed:\n' + '\n'.join(problems))


if __name__ == '__main__':
    main()
