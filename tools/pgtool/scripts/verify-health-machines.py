#!/usr/bin/env python3
"""在两台实体机器上验收 pg health 的整套测试预算换算。

两台 macOS 或 Linux 机器都需要 Git（2.28 或以上）、Python 3.9 或以上和空闲 CPU。建议预留几十分钟。
脚本从 Git 快照运行同一版 pg 和完整的 pgtool 测试，不需要安装 pgtool。

1. 在基准机的Project Garden 代码仓里运行（默认取 HEAD，可加 --commit <提交>）
   python3 tools/pgtool/scripts/verify-health-machines.py reference /tmp/health-kit
2. 把新建的 health-kit 目录交给另一台机器的操作者，在该机运行
   python3 health-kit/verify-health-machines.py peer health-kit --output peer.json
3. 把 peer.json 交还。两份 JSON 都有同一组提交号、时长、预算和判定。
   退出码 0 表示本机普通提交通过、故意变慢的提交被时长预算拦下。

临时仓和 HOME 结束时清理。原有测试套照常使用账户下的 Python 测试缓存。
仅交换 Git bundle、脚本、预算和验收结果。
故意变慢的提交连续跑三遍全套，保持负载的构成，并给实测超预算至少两成留出余量。
若报告机器忙或测试未通过，排除原因后重新运行对应命令。
"""

import argparse
import json
import math
import os
from pathlib import Path
import platform
import shlex
import shutil
import subprocess
import sys
import tarfile
import tempfile


GROUP, SUITE = 'test', 'unit'
SLOW_BRANCH = 'regressed'
BUNDLE, REPORT = 'commits.bundle', 'reference.json'
METRIC = GROUP + '/total-time'
WRAPPER = 'scripts/verify-health-suite.py'
BASELINE = 'scripts/verify-health-baseline.json'
SLOW_MINIMUM = 1.20
PEER_MARGIN = 1.10


def require(condition, message):
    if not condition:
        raise ValueError(message)


def positive(value):
    return type(value) in (int, float) and math.isfinite(value) and value > 0


def read_json(path):
    return json.loads(path.read_text(encoding='utf-8'))


def write_json(path, data):
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')


def run(argv, cwd, env, allowed=(0,)):
    result = subprocess.run(argv, cwd=cwd, env=env, capture_output=True, encoding='utf-8', errors='replace')
    if result.returncode not in allowed:
        tail = (result.stdout[-2500:] + result.stderr[-2500:]).strip()
        raise ValueError('%s 退出码 %d\n%s' % (shlex.join(argv), result.returncode, tail))
    return result


class Workspace:
    def __init__(self, top):
        self.top = top
        self.repo = top / 'code'
        home, scratch = top / 'home', top / 'tmp'
        home.mkdir()
        scratch.mkdir()
        self.env = {k: v for k, v in os.environ.items() if k in ('PATH', 'LANG') or k.startswith('LC_')}
        self.env.update(HOME=str(home), PASEO_HOME=str(home / '.paseo'), TMPDIR=str(scratch),
                        GIT_CONFIG_NOSYSTEM='1', GIT_CONFIG_GLOBAL=os.devnull, GIT_TERMINAL_PROMPT='0',
                        GIT_AUTHOR_NAME='pg acceptance', GIT_AUTHOR_EMAIL='pg@example.invalid',
                        GIT_COMMITTER_NAME='pg acceptance', GIT_COMMITTER_EMAIL='pg@example.invalid',
                        PYTHONUTF8='1', PYTHONPYCACHEPREFIX=str(top / 'pycache'),
                        PYTHONPATH=str(self.repo / 'tools/pgtool/src'))

    def git(self, *args, cwd=None):
        return run(['git', *map(str, args)], cwd or self.repo, self.env).stdout.strip()

    def pg(self, *args, allowed=(0,)):
        return run([sys.executable, '-m', 'pgtool', *map(str, args)], self.repo, self.env, allowed)

    def plan(self):
        ratio_help = self.pg('health', 'ratio', '--help')
        require('pg health ratio' in ratio_help.stdout, '所选提交的 pg 缺少 pg health ratio 命令')
        self.pg('plan', 'init', '--name', 'health-machines-acceptance')
        return Path(json.loads(self.pg('plan', 'path', '--json').stdout)['config'])

    def show(self):
        repos = json.loads(self.pg('health', 'show', '--json').stdout)['repos']
        return next(group for repo in repos for group in repo['groups'] if group['name'] == GROUP)

    def calibrate(self):
        print('pg health ratio %s 正在量整套测试，正常需要三趟有效实测。' % SUITE, flush=True)
        result = self.pg('health', 'ratio', SUITE)
        for stream in (result.stdout, result.stderr):
            if stream.strip():
                print(stream.strip(), flush=True)
        return self.show()

    def measure(self, commit):
        self.git('switch', '--quiet', '--detach', commit)
        print('pg health run %s 正在量 %s。' % (SUITE, commit[:12]), flush=True)
        result = self.pg('health', 'run', SUITE)
        if result.stderr.strip():
            print(result.stderr.strip().splitlines()[-1], flush=True)
        # 读刚写的同提交历史，用 pg 的判忙口径，保留换算之前的整趟进程树 CPU 秒。
        reader = '''
import json
import os
import sys
from pgtool.health_times import History, busy
commit, suite = sys.argv[1:]
runs = History(os.getcwd(), commit).standard_runs()
record = next((r for r in runs if r['commit'] == commit and suite in r['cpu_totals']), None)
print(json.dumps(dict(record, busy=busy(record)) if record else None))
'''
        observed = run([sys.executable, '-c', reader, commit, SUITE], self.repo, self.env)
        record = json.loads(observed.stdout)
        require(record and positive(record['cpu_totals'][SUITE]) and not record['dirty'],
                '提交 %s 没有干净且有效的整趟 CPU 实测' % commit[:12])
        require(not record['busy'] and not record['overlap'],
                '提交 %s 的实测机器忙或与别的检查重叠，其他进程平均占 %s 核。等机器空闲后重试。'
                % (commit[:12], record.get('others', '未知')))
        return record

    def verdict(self, good, commit, record, budget, ratio, *, expected):
        result_path = self.top / 'health.json'
        result_path.unlink(missing_ok=True)
        checked = self.pg('health', GROUP, '--base', good, '--json', result_path, allowed=(0, 1))
        result = read_json(result_path)
        group, = result['groups']
        metric, = [m for m in group['metrics'] if m['id'] == 'total-time']
        detail, = [d for d in metric['details'] if d['suite'] == SUITE]
        cpu = record['cpu_totals'][SUITE]
        converted = cpu / ratio
        print('%s %s，实测 %.2f CPU 秒 ÷ %.4f = %.2f 基准机 CPU 秒，预算 %.2f'
              % (commit[:12], detail['status'], cpu, ratio, converted, budget), flush=True)
        require(result['commit'] == commit and result['fork'] == good and not group['unmeasured'],
                '提交、比较点或实测状态不符合预期\n' + checked.stdout.strip())
        require(detail['limit'] == budget and positive(detail['now'])
                and math.isclose(detail['now'], converted, rel_tol=0.001),
                'pg health 没有用共同预算评估换算后的整套实测\n' + checked.stdout.strip())
        if expected == 'pass':
            passed = converted <= budget and checked.returncode == 0 and detail['status'] in ('ok', 'warn')
        else:
            passed = (checked.returncode == 1 and detail['status'] == 'red' and len(group['red']) == 1
                      and group['red'][0].startswith(METRIC + ' ' + SUITE + ' '))
        require(passed, '提交 %s 的时长判定不符合预期\n%s' % (commit[:12], checked.stdout.strip()))
        return {'commit': commit, 'exit': checked.returncode, 'status': detail['status'], 'cpu_seconds': cpu,
                'reference_cpu_seconds': converted, 'others': record['others'], 'cpus': record['cpus'],
                'red': group['red'], 'warn': group['warn']}


def prepare(work, source):
    root = Path(work.git('rev-parse', '--show-toplevel', cwd=Path.cwd()))
    source = work.git('rev-parse', '--verify', '--end-of-options', source + '^{commit}', cwd=root)
    archive = work.top / 'source.tar'
    work.git('archive', '--format=tar', '--output=' + str(archive), source, cwd=root)
    work.repo.mkdir()
    with tarfile.open(archive) as contents:
        files = contents.getmembers()
        require(all((entry.isfile() or entry.isdir()) and not Path(entry.name).is_absolute()
                    and '..' not in Path(entry.name).parts for entry in files), '代码快照含不能解包的路径或链接')
        contents.extractall(work.repo, members=files)
    write_json(work.repo / '.health.json', {'groups': [
        {'name': GROUP, 'standard': 'test', 'baseline': BASELINE, 'metrics': [], 'suites': [
            {'name': SUITE, 'runner': 'plain', 'run': 'python3 ' + WRAPPER + ' --jobs {jobs}',
             'tests': ['tools/pgtool/tests/**/*.py'], 'code': ['tools/pgtool/src/**/*.py', 'scripts/*.py']}]}]})
    write_json(work.repo / BASELINE, {})
    workload = '''import subprocess
import sys

command = [sys.executable, 'scripts/tests.py', *sys.argv[1:]]
for _ in range(%d):
    subprocess.run(command, check=True)
'''
    wrapper = work.repo / WRAPPER
    wrapper.write_text(workload % 1, encoding='utf-8')
    work.git('init', '--quiet', '--template=', '-b', 'main')
    work.git('add', '--all')
    work.git('commit', '--quiet', '-m', 'test: run the full pgtool suite')
    good = work.git('rev-parse', 'HEAD')
    work.git('switch', '--quiet', '-c', SLOW_BRANCH)
    wrapper.write_text(workload % 3, encoding='utf-8')
    work.git('commit', '--quiet', '-am', 'test: run the full pgtool suite three times')
    slow = work.git('rev-parse', 'HEAD')
    work.git('switch', '--quiet', 'main')
    return {'source_commit': source, 'good_commit': good, 'regressed_commit': slow}


def machine(group, good, reference):
    local = group.get('machine') or {}
    suite = local.get('suites', {}).get(SUITE, {})
    ratio = suite.get('ratio')
    require(local.get('base_commit') == good and local.get('reference') is reference and positive(ratio),
            '没量到本机对基准提交 %s 的比例（%s）' % (good[:12], suite.get('reason') or suite.get('status') or '无记录'))
    require(not reference or ratio == 1, '基准机的比例必须为 1')
    return {'reference': reference, 'base_commit': good, 'ratio': ratio, 'status': suite['status'],
            'system': platform.system(), 'architecture': platform.machine(), 'python': platform.python_version()}


def reference(work, kit, source):
    require(not kit.exists(), '验收包目录已经存在：%s' % kit)
    require(kit.parent.is_dir(), '验收包目录的父目录不存在：%s' % kit.parent)
    report = prepare(work, source)
    good, slow = report['good_commit'], report['regressed_commit']
    work.plan()
    work.pg('health', 'set', GROUP, '--budget', 'total.' + SUITE + '=1')
    work.pg('health', 'set', GROUP, '--enabled', 'true')
    work.pg('health', 'set', METRIC, '--level', 'warn')
    measured = work.calibrate()
    report['machine'] = machine(measured, good, True)
    base = measured['budget']['base']
    require(base['commit'] == good and positive(base['total'][SUITE]), '基准记录缺同一提交的整趟 CPU 秒')
    # 给普通提交在两台机器上的实测留余量；三遍全套的实测仍须超预算两成。
    limit = round(base['total'][SUITE] * 1.55, 6)
    work.pg('health', 'set', GROUP, '--budget', 'total.%s=%s' % (SUITE, limit), '--why', '按基准实测设置双机验收预算')
    normal = work.measure(good)
    work.pg('health', 'set', METRIC, '--level', 'block')
    report.update(version=1, budget=work.show()['budget'])
    report['good'] = work.verdict(good, good, normal, limit, 1, expected='pass')
    regressed = work.measure(slow)
    require(regressed['cpu_totals'][SUITE] >= limit * SLOW_MINIMUM,
            '故意变慢的提交实测 %.2f CPU 秒，未达到预算 %.2f 的 1.20 倍' % (regressed['cpu_totals'][SUITE], limit))
    report['regressed'] = work.verdict(good, slow, regressed, limit, 1, expected='block')
    kit.mkdir()
    work.git('bundle', 'create', kit / BUNDLE, 'main', SLOW_BRANCH)
    shutil.copyfile(__file__, kit / Path(__file__).name)
    write_json(kit / REPORT, report)
    print('基准机验收通过。把 %s 交给另一台机器的操作者。' % kit)


def peer(work, kit, output):
    require(not output.exists(), '结果文件已经存在：%s' % output)
    require(output.parent.is_dir(), '结果文件的父目录不存在：%s' % output.parent)
    shared = read_json(kit / REPORT)
    require(shared['version'] == 1, '验收包版本不受支持')
    good, slow, budget = shared['good_commit'], shared['regressed_commit'], shared['budget']
    require(shared['good']['commit'] == good and shared['good']['exit'] == 0
            and shared['regressed']['commit'] == slow and shared['regressed']['exit'] == 1,
            '验收包缺基准机通过和拦截的判定')
    limit = budget['total'][SUITE]
    require(positive(limit) and budget['base']['commit'] == good
            and shared['regressed']['cpu_seconds'] >= limit * SLOW_MINIMUM, '验收包的基准记录或预算不符合预期')
    work.git('clone', '--quiet', '--template=', '--branch', 'main', kit / BUNDLE, work.repo, cwd=work.top)
    work.git('branch', SLOW_BRANCH, 'origin/' + SLOW_BRANCH)
    work.git('remote', 'remove', 'origin')
    require((work.git('rev-parse', 'main'), work.git('rev-parse', SLOW_BRANCH), work.git('rev-parse', SLOW_BRANCH + '^'))
            == (good, slow, good), '验收包的 Git 提交与基准机结果不一致')
    config = work.plan()
    plan = read_json(config)
    plan['repos'][0]['health'] = {GROUP: {'enabled': True, 'levels': {'total-time': 'block'}, 'budget': budget}}
    write_json(config, plan)
    work.pg('plan', 'push')
    measured = work.calibrate()
    local = machine(measured, good, False)
    require(measured['budget'] == budget, '两台机器读到的预算或基准记录不同')
    ratio = local['ratio']
    normal = work.verdict(good, good, work.measure(good), limit, ratio, expected='pass')
    regressed = work.measure(slow)
    require(regressed['cpu_totals'][SUITE] / ratio > limit * PEER_MARGIN,
            '故意变慢的提交实测 %.2f CPU 秒，换算后 %.2f 秒，未超过预算 %.2f 的 1.10 倍'
            % (regressed['cpu_totals'][SUITE], regressed['cpu_totals'][SUITE] / ratio, limit))
    blocked = work.verdict(good, slow, regressed, limit, ratio, expected='block')
    with output.open('x', encoding='utf-8') as stream:
        json.dump({'version': 1, 'source_commit': shared['source_commit'], 'budget': budget, 'machine': local,
                   'good': normal, 'regressed': blocked}, stream, ensure_ascii=False, indent=2)
        stream.write('\n')
    print('两台机器的判定一致。结果写入 %s。' % output)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    modes = parser.add_subparsers(dest='mode', required=True)
    base = modes.add_parser('reference', help='在基准机量比例、验两个提交并生成验收包')
    base.add_argument('kit', type=Path, help='待创建的验收包目录')
    base.add_argument('--commit', default='HEAD', help='Project Garden 代码仓的 Git 提交，默认 HEAD')
    other = modes.add_parser('peer', help='在另一台机器复验同一份验收包')
    other.add_argument('kit', type=Path, help='从基准机交来的验收包目录')
    other.add_argument('--output', required=True, type=Path, help='待创建的结果 JSON 路径')
    args = parser.parse_args()
    try:
        require(sys.version_info >= (3, 9), '需要 Python 3.9 或以上')
        with tempfile.TemporaryDirectory(prefix='pg-health-machines-') as temp:
            work = Workspace(Path(temp).resolve())
            if args.mode == 'reference':
                reference(work, args.kit.resolve(), args.commit)
            else:
                peer(work, args.kit.resolve(), args.output.resolve())
    except (KeyError, OSError, StopIteration, TypeError, ValueError, subprocess.SubprocessError, tarfile.TarError) as error:
        print('双机验收失败：%s' % (str(error) or type(error).__name__), file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        return 130
    return 0


if __name__ == '__main__':
    sys.exit(main())
