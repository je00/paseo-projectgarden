"""量 Go 测试二进制和它等到的子进程，包目录由 go test 设为工作目录。"""
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import time

try:
    import resource
except ImportError:
    resource = None

args = sys.argv[1:]
binary = args[0]
test_binary = binary.lower().endswith(('.test', '.test.exe'))
if not test_binary and os.name != 'nt':
    os.execv(binary, args)

start = time.monotonic()
result = subprocess.run(args)
exit_code = result.returncode if result.returncode >= 0 else 128 - result.returncode
if not test_binary:
    sys.exit(exit_code)
package = os.path.relpath(os.path.realpath(os.getcwd()), os.path.realpath(os.environ['PG_HEALTH_ROOT']))
item = package.replace(os.sep, '/') + '::(package)'
record = {'wall': {item: time.monotonic() - start}, 'executed': {item: 1},
          'failed': [item] if exit_code else [], 'complete': exit_code == 0}
if resource is not None:
    spent = resource.getrusage(resource.RUSAGE_CHILDREN)
    record['cpu'] = {item: spent.ru_utime + spent.ru_stime}
# go test 在 PATH 最前面放实际选中的工具链的 bin；就地读 VERSION，不另外启动 go。
if go := shutil.which('go'):
    try:
        version = (Path(go).resolve().parent.parent / 'VERSION').read_text(encoding='utf-8')
    except (OSError, ValueError):
        version = ''
    if match := re.search(r'go(\d+\.\d+)', version):
        record['runtime'] = match[1]
with open(os.path.join(os.environ['PG_HEALTH_DIR'], f'go-{os.getpid()}.json'), 'w', encoding='utf-8') as stream:
    json.dump(record, stream, ensure_ascii=False)
sys.exit(exit_code)
