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


RETIRED_DELIVERY = re.compile(r'上线|\bLive\b')
LEGACY_ROLES = '"规划", "部署", "上线", "项目管理"'
COMPATIBILITY = {
    'plugins/projectgarden/skills/projectgarden-rules/SKILL.md': (
        'Legacy Chinese titles `<project> 上线` and `<project> 配上线方式` remain recognized',
    ),
    'plugins/projectgarden/skills/dev-workflow/references/deploy.md': (
        'legacy `<project> 配上线方式` remains recognized',
    ),
    'spec/README.md': ('Legacy headings `上线前查什么` and `怎么上`',
                       'legacy locks without `kind` match holder prefixes `上线` or `打上线标记`',
                       'Legacy titles `上线` and `配上线方式`'),
    'spec/projectgarden.schema.json': (LEGACY_ROLES,),
    'spec/fixtures/standing-roles.json': (LEGACY_ROLES,),
    'spec/fixtures/session-kinds.json': ('"session": "商城 上线"', '"session": "商城 配上线方式"'),
    'spec/fixtures/deploy-roles.json': ('## 上线前查什么',),
    'tools/pgtool/src/pgtool/parse.py': ("'部署', '上线', '项目管理'", "('部署', '上线', 'deploy')",
                                       "'配上线方式': 'deploy'", "'上线前查什么': DEPLOY_SECTIONS['en'][0]"),
    'tools/pgtool/src/pgtool/landfacts.py': ("holder.startswith(('上线', '打上线标记'))",),
    'tools/pgtool/tests/test_i18n.py': ("'上线'", "'打上线标记'", "'配上线方式'", "'上线前查什么'"),
    'tools/pgtool/tests/test_layers.py': ("'holder': '上线有关的步骤'", "'holder': '打上线标记（旧锁）'"),
    'docs/adr/0008-paseo-live-session-overlay.md': ('Overlay Live Paseo Session State',),
    'docs/adr/0014-detailing-from-live-turns.md': ('the Live Overlay',),
}


def retired_delivery(name, line):
    if name == 'scripts/check-old-names.py':
        return False
    if name == 'spec/README.md' and (entry := re.match(r'^- (\d+)[：:（]', line)) and int(entry[1]) <= 141:
        return False
    for fragment in COMPATIBILITY.get(name, ()):
        line = line.replace(fragment, '')
    return RETIRED_DELIVERY.search(line)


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
            if OLD_NAME.search(line) or retired_delivery(name, line):
                problems.append(f'{name}:{number}: {line}')
    if problems:
        raise SystemExit('Retired branding or delivery terminology:\n' + '\n'.join(problems))


if __name__ == '__main__':
    main()
