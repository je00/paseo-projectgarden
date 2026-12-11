"""Keep README and marketplace screenshots sharp: every one must be a 2x capture.

1x screenshots look blurry in the GitHub README column on high-density screens.
Minimum pixel widths by kind: full desktop window 2400, cropped question card 1700, phone view 800.
"""
import json
from pathlib import Path
import re
import struct

ROOT = Path(__file__).resolve().parents[1]
PLUGIN = ROOT / 'tools/paseo-plugin'
READMES = ('README.md', 'README.zh-CN.md')
SCREENSHOT_DIRS = ('docs/assets/screenshots/', 'tools/paseo-plugin/assets/')
NOT_SCREENSHOTS = {'tools/paseo-plugin/assets/icon.png'}
MIN_WIDTH = (('compact', 800), ('question-card', 1700))
DESKTOP_MIN_WIDTH = 2400
PNG_SIGNATURE = b'\x89PNG\r\n\x1a\n'
IMAGE_REF = re.compile(r'(?:src|srcset)="([^"]+\.png)"|!\[[^\]]*\]\(([^)\s]+\.png)\)')


def referenced():
    refs = {}
    for readme in READMES:
        for match in IMAGE_REF.finditer((ROOT / readme).read_text(encoding='utf-8')):
            refs.setdefault(match.group(1) or match.group(2), readme)
    manifest = json.loads((PLUGIN / 'paseo-plugin.json').read_text(encoding='utf-8'))
    for media in manifest.get('media', []):
        refs.setdefault((PLUGIN / media).relative_to(ROOT).as_posix(), 'tools/paseo-plugin/paseo-plugin.json media')
    return {path: source for path, source in refs.items()
            if path.startswith(SCREENSHOT_DIRS) and path not in NOT_SCREENSHOTS}


def png_size(path):
    """Width and height from the IHDR header, or None when the file is not a PNG."""
    head = path.read_bytes()[:24]
    if len(head) < 24 or head[:8] != PNG_SIGNATURE or head[12:16] != b'IHDR':
        return None
    return struct.unpack('>II', head[16:24])


def min_width(path):
    name = Path(path).name
    return next((width for key, width in MIN_WIDTH if key in name), DESKTOP_MIN_WIDTH)


def main():
    problems = []
    for path, source in sorted(referenced().items()):
        file = ROOT / path
        if not file.is_file() or file.stat().st_size == 0:
            problems.append(f'{path} (from {source}): missing or empty')
            continue
        size = png_size(file)
        if size is None or 0 in size:
            problems.append(f'{path} (from {source}): not a valid PNG')
            continue
        width, height = size
        if width < min_width(path):
            problems.append(f'{path} (from {source}): {width}x{height}, needs width >= {min_width(path)} (capture at deviceScaleFactor 2)')
    if problems:
        raise SystemExit('Screenshots below the 2x resolution floor:\n' + '\n'.join(problems))


if __name__ == '__main__':
    main()
