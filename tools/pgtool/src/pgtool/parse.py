# -*- coding: utf-8 -*-
"""纯文字认法，给 Git 日志、检查、事件和界面共用。"""
import json
import re
from .i18n import translator


t = translator(__name__)
legacy = translator(__name__, fixed='zh')


MAINS = {'main', 'master', 'HEAD'}
REMOTE_MERGE = re.compile(r"^Merge remote-tracking branch '([^']+)'")
LEGACY_MERGE = re.compile(r"^Merge ([A-Za-z0-9._/-]+)(?:\s|$)")
NON_BRANCH_MERGES = {'branch', 'branches', 'remote-tracking', 'tag', 'tags', 'commit', 'commits', 'pull'}


MERGE_SUBJECTS = (
    re.compile(r"^Merge branch '([^']+)'"),                                  # git 默认（技能 commit-style）
    REMOTE_MERGE,
    re.compile(r"^Merge pull request #\d+ from [^/\s]+/(\S+)"),               # 平台合并
    LEGACY_MERGE,
    re.compile(r"^合并\s*`?([A-Za-z0-9._/-]+)"),                               # 旧中文写法
)


def merged_branch(subj, *, mains=MAINS):
    """Return the branch named by the subject, or None for main syncs and other commits."""
    for rx in MERGE_SUBJECTS:
        m = rx.match(subj)
        if m:
            b = m.group(1)
            if rx is LEGACY_MERGE and b in NON_BRANCH_MERGES:
                return None
            if rx is REMOTE_MERGE and b.partition('/')[2] in mains:
                return None
            if b in mains:
                return None
            b = b.removeprefix('origin/')
            return None if b in mains else b
    return None


def _guide_sections(*headings):
    return {'en': headings, 'zh': tuple(legacy(title) for title in headings)}


DEPLOY_SECTIONS = _guide_sections('Pre-deployment checks', 'Deployment procedure', 'Verification', 'Rollback')
DEPLOY_ALIASES = {'上线前查什么': DEPLOY_SECTIONS['en'][0], '怎么上': DEPLOY_SECTIONS['en'][1]}
RELEASE_SECTIONS = _guide_sections('Pre-release checks', 'Build and verification', 'Release procedure',
                                   'Post-release verification')


def release_problems(text):
    return _guide_problems(text, RELEASE_SECTIONS, 'RELEASE.md')


def _guide_problems(text, titles, filename, extra_aliases=None):
    """Check required guide sections, including translated headings in the same file."""
    if text is None:
        return [t('Cannot read {file}. Use UTF-8', file=filename)]
    aliases = dict(zip(titles['zh'], titles['en']))
    aliases.update(extra_aliases or {})
    sections = {}
    heading = fence = None
    in_comment = False
    for line in text.splitlines():
        if fence is None:
            if in_comment:
                _, end, line = line.partition('-->')
                if not end:
                    continue
            line, start, _ = re.sub(r'<!--.*?-->', '', line).partition('<!--')
            in_comment = bool(start)
        marker = re.match(r'^ {0,3}(```+|~~~+)(.*)$', line)
        if marker and fence is None:
            fence = marker[1]
        elif marker and marker[1].startswith(fence) and not marker[2].strip():
            fence = None
        elif fence is None and line.startswith('## '):
            title = line[3:].strip()
            heading = aliases.get(title, title)
            sections.setdefault(heading, False)
        elif heading and line.strip():
            sections[heading] = True
    return [t('Missing "{heading}"', heading=t(title)) if title not in sections
            else t('"{heading}" has no content', heading=t(title))
            for title in titles['en'] if not sections.get(title)]


def deploy_repo(repos, want, exclude=None):
    """按配置顺序认仓库名或标签，仓库只能跟着其他仓库部署。"""
    return next((r['name'] for r in repos if r['name'] != exclude and want in (r['name'], r.get('label'))), None)


def _deploy_with(value):
    if isinstance(value, dict) and set(value) == {'with'}:
        repo = value['with']
        if isinstance(repo, str) and repo.strip():
            return repo
    return None


def _deploy_manual(value):
    return isinstance(value, dict) and set(value) == {'manual'} and value['manual'] is True


def deploy_roles(repos, default=None, manuals=None):
    """照约定「部署方式」认项目默认、仓库盖写和 DEPLOY.md，给自动部署分组。"""
    manuals = manuals or {}
    names = [r['name'] for r in repos]
    roles, follows, bad = {}, {}, []

    default_with = _deploy_with(default)
    if default is not None and not (default is True or _deploy_manual(default) or default_with):
        bad.append(t('Invalid default project deploy setting: {value}', value=json.dumps(default, ensure_ascii=False)))
        default = None

    for r in repos:
        name, value = r['name'], r.get('deploy', default)
        want = _deploy_with(value)
        roles[name] = 'unset'
        if value is True:
            roles[name] = 'none'
        elif isinstance(value, str) and value.strip():
            roles[name] = 'run'
        elif value is None or value is False or _deploy_manual(value):
            if name in manuals:
                problems = _guide_problems(manuals[name], DEPLOY_SECTIONS, 'DEPLOY.md', DEPLOY_ALIASES)
                if problems:
                    bad.append(t('DEPLOY.md for repository {repo}: {error}', repo=name, error=t(', ').join(problems)))
                else:
                    roles[name] = 'manual'
            elif _deploy_manual(value):
                bad.append(t('Repository {repo} has no DEPLOY.md at its root. Run pg deploy mode template to generate one', repo=name))
        elif want:
            follows[name] = (want, 'deploy' not in r)
        else:
            bad.append(t('Invalid deploy setting for repository {repo}: {value}', repo=name, value=json.dumps(value, ensure_ascii=False)))

    leader = deploy_repo(repos, default_with) if default_with else None
    if default_with and roles.get(leader) != 'run':
        bad.append(t('The default deploy target "{repo}" must define a deploy command in repos', repo=default_with))
    leads = {}
    for name, (want, inherited) in follows.items():
        head = leader if inherited else deploy_repo(repos, want, name)
        if roles.get(head) == 'run':
            leads[name] = head
            roles[name] = 'with:' + head
        elif not inherited:
            bad.append(t('Repository {repo} must follow another repository that defines a deploy command in repos. Check "{target}"', repo=name, target=want))

    order = dict.fromkeys(leads.get(n, n) for n in names)
    groups = [[head] + [n for n in names if leads.get(n) == head] for head in order if roles[head] == 'run']
    modes = set(roles.values())
    return {'roles': roles, 'groups': groups, 'bad': bad,
            'no_deploy': not bad and modes == {'none'},
            'auto': not bad and bool(groups) and modes.isdisjoint({'manual', 'unset'})}


def cells(line):
    return [c.strip() for c in line.strip().strip('|').split('|')]


# 像秘密的：私钥、WireGuard 一类的 key=…、各家令牌、password/secret/token/api_key=…、UUID（跟各项目检查里扫秘密的正则同一类）
SECRET = re.compile(
    r'-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:private|preshared)key\s*=\s*[A-Za-z0-9+/]{42,43}=|gh[pousr]_[A-Za-z0-9]{36}'
    r'|glpat-[A-Za-z0-9_-]{20}|xox[abprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|(?:^|[^a-z0-9_-])sk-(?:ant-|proj-)?[A-Za-z0-9_-]{32,}'
    r'|(?:^|[^a-z])(?:pass(?:word|wd)?|secret|token|api[_-]?key)[^a-z0-9]{0,3}[:=][^a-z0-9]{0,3}[A-Za-z0-9+/_.!@#$%^&*-]{12,}'
    r'|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', re.I)


def added_lines(diff):
    """git diff -U0 的输出 -> (删掉的行连成的一段字, [(文件, 新文件里的行号, 新加的那行)])。扫秘密、扫真实信息共用。
    哪些行是正文按 @@ 里写的行数认：正文以「++ 」「-- 」开头的，diff 里是「+++ 」「--- 」，照样是正文，不当文件头；
    带上下文行的（环境里的 GIT_DIFF_OPTS 盖过 -U0）也认：@@ 的行数两边都算上下文。"""
    gone, out, f, n, adds, dels = [], [], '', 0, 0, 0
    for l in diff.split('\n'):
        if adds or dels:
            if l.startswith('+') and adds:
                out.append((f, n, l[1:]))
                n, adds = n + 1, adds - 1
            elif l.startswith('-') and dels:
                gone.append(l[1:])
                dels -= 1
            elif l.startswith(' '):         # 上下文行：两边各算一行
                n, adds, dels = n + 1, max(adds - 1, 0), max(dels - 1, 0)
            continue                        # 「\ No newline at end of file」这类
        if l.startswith('+++ '):
            f = l[6:] if l.startswith('+++ b/') else l[4:]
        elif l.startswith('@@'):
            m = re.match(r'@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@', l)
            if m:
                dels, n, adds = int(m.group(1) or 1), int(m.group(2)), int(m.group(3) or 1)
    return '\n'.join(gone), out


def secrets_added(diff):
    """git diff -U0 的输出里新加的行有没有像秘密的 -> [(文件, 行号, 遮掉大半的那段)]。托管计划同步时扫即将推送的提交。
    挪动不扫：命中的那段字在同一份 diff 删掉的行里原样出现过（如收口把步文件挪进 steps/done/），它本来就在远端，不是新加的。"""
    gone, lines = added_lines(diff)
    out = []
    for f, n, l in lines:
        m = SECRET.search(l)
        if m and m.group(0) not in gone:
            out.append((f, n, m.group(0).strip()[:6] + '…'))
    return out


def real_info_words(text):
    """真实信息清单 -> 词的列表（spec「真实信息」）：只有空白的行、# 顶格的行跳过，别的行原样是词（前后的空白也算）。
    跟整仓检查原来的 grep 一样认：grep -v '^[[:space:]]*$' | grep -v '^#'，再 grep -iF。"""
    return [w for w in text.splitlines() if w.strip() and not w.startswith('#')]


def real_info_compile(words):
    """清单的词 -> [(词, 不分大小写的正则)]，扫很多行时先编好。"""
    return [(w, re.compile(re.escape(w), re.I)) for w in words]


def real_info_hits(line, words, gone=None):
    """一行字命中清单里的哪些词（英文不分大小写，词是普通字不是正则），按清单的先后。
    gone 给了的：命中的那段原样（大小写照这行）在 gone 里出现过的不算（挪动）；一行里有一处不是挪的就算。"""
    res = words if words and isinstance(words[0], tuple) else real_info_compile(words)
    return [w for w, r in res if any(gone is None or m.group(0) not in gone for m in r.finditer(line))]


def real_info_added(diff, words, gone=None):
    """git diff -U0 的输出里新加的行命中清单的 -> [(文件, 新文件里的行号, 清单里的词)]。挪动不扫，同 secrets_added；
    gone 给了的，挪动的来源只认它（一次推几个提交时，调用的一方算好远端原来就有的行），不认这份 diff 自己删掉的行。"""
    own, lines = added_lines(diff)
    gone = own if gone is None else gone
    res = words if words and isinstance(words[0], tuple) else real_info_compile(words)
    return [(f, n, w) for f, n, l in lines for w in real_info_hits(l, res, gone)] if res else []


def short(s, n=22):
    """长句取个短名：到第一个括号、冒号或句号为止，再截 n 字。"""
    s = s.replace('`', '').replace('**', '')
    s = re.split(r'[（(：:；。]', s, 1)[0].strip()
    return s if len(s) <= n else s[:n] + '…'


def has_name(text, name):
    return re.search(r'(?<![\w-])%s(?![\w-])' % re.escape(name), text.replace('`', '')) is not None


def owner_branch(fname, branches):
    """工作文件挂在哪个分支上：文件名用分支名开头（`login-fix-验收题.md` 挂在 `login-fix`），几个都对得上的取最长的；没有给 None。"""
    return max((b for b in branches if fname.startswith(b + '-') or fname[:-3] == b), key=len, default=None)


MACHINE = None           # 范围里共用的机器或环境写「机器:<名>」
ROLES = ('planning', 'deploy', 'project management', '规划', '部署', '上线', '项目管理')     # 配置没写 roles 时的固定角色：一步一个会话的协调会话；老做法的主线由项目写进 roles


def roles(cfg):
    """计划里不写也存在的角色：配置 roles 照写，没写是 ROLES。"""
    return list(cfg['roles'] if 'roles' in cfg else ROLES)


def scope_path(p):
    """范围里的路径按段写：开头的 ./、连着的 /、首尾的 / 不算；`.` 是整个仓库（空字符串）。"""
    segs = [s for s in p.strip().split('/') if s and s != '.']
    return '/'.join(segs)


def scope_overlaps(a, b):
    """照范围声明顺序给出每对重叠项。同仓库按路径段比前缀，机器项按名字比。"""
    for x in a:
        for y in b:
            if x[0] != y[0]:
                continue
            if x[0] == MACHINE:
                if x[1] == y[1]:
                    yield x, y
                continue
            xs, ys = [s for s in x[1].split('/') if s], [s for s in y[1].split('/') if s]
            n = min(len(xs), len(ys))
            if xs[:n] == ys[:n]:
                yield x, y


def scope_is_file(path, known=None):
    if known is not None:
        return known
    return '.' in path.rsplit('/', 1)[-1][1:]


def scope_text(item, labels=None, main_repo='', is_file=None, *, machine=None, whole=None):
    """一项范围给人看的写法：「机器:测试机」「tools/pgtool/」「私域 pay/」「README.md」，整个仓库写「（整个仓库）」。
    目录加 /、文件不加：is_file(仓库, 路径) 给了且答得上（True/False）照它（读仓库里有没有这个文件），答不上（None）看最后一段
    像不像文件名（点不在开头的带扩展名）。"""
    if item[0] == MACHINE:
        return t('machine:{name}', name=item[1]) if machine is None else machine.format(name=item[1])
    known = is_file(item[0], item[1]) if is_file and item[1] else None
    file = scope_is_file(item[1], known)
    path = (item[1] if file else item[1] + '/') if item[1] else (t('(entire repository)') if whole is None else whole)
    return path if item[0] == main_repo else '%s %s' % ((labels or {}).get(item[0], item[0]), path)


SESSION_TASK_SEPARATOR = re.compile(r'[｜|]')
PLANNING_SESSION_NAMES = ('规划', 'planning')


def line_key(s, project=''):
    """线名的比较键：会话名「｜」前那段；会话名写「<项目> <线名>」的，开头的项目名（写全，或项目名开头的一段，
    如「商城」之于「商城开发」）连空格去掉；再去掉末尾的「线」。project 不给就不去开头；全机只有一个的角色不带项目名，照旧。"""
    project = (project or '').strip()
    s = SESSION_TASK_SEPARATOR.split(s or '', maxsplit=1)[0].strip()
    head, _, rest = s.partition(' ')
    if project and s.lower().startswith(project.lower() + ' '):
        s = s[len(project):].strip()
    elif project and rest.strip() and project.lower().startswith(head.lower()):
        s = rest.strip()
    return s[:-1] if s.endswith('线') and len(s) > 2 else s


def session_task(name):
    """取第一个竖线后的规划事项。澄清和立项的事项后可带说明。"""
    parts = SESSION_TASK_SEPARATOR.split(name or '', maxsplit=1)
    task = parts[1].strip() if len(parts) == 2 else ''
    head = task.partition(' ')[0]
    return head if head.casefold() in ('澄清', 'clarify', '立项', 'promote') else task


def resident_planning(name, project=''):
    """当面规划和裸规划名可作为常驻规划标题。"""
    return (line_key(name, project).casefold() in PLANNING_SESSION_NAMES
            and session_task(name).casefold() in ('', '当面规划', 'interactive'))


DEPLOY_SESSION_NAMES = ('部署', '上线', 'deploy')

SESSION_KINDS = {
    **dict.fromkeys(PLANNING_SESSION_NAMES, 'plan'),
    '复盘': 'plan', 'review': 'plan',
    '配测试健康': 'plan', 'test health setup': 'plan',
    '配部署方式': 'deploy', '配上线方式': 'deploy',
    '配发布方式': 'deploy', 'release setup': 'deploy', 'deploy setup': 'deploy',
    **dict.fromkeys(DEPLOY_SESSION_NAMES, 'deploy'),
    '发布': 'release', 'release': 'release',
}


def session_kind(name, project=''):
    """按会话名确定开工先读的种类（spec「Read First」）。"""
    return SESSION_KINDS.get(line_key(name, project).casefold(), 'step')


MARKDOWN_FENCE = re.compile(r'^ {0,3}(`{3,}|~{3,})(.*)$')


def markdown_lines(body):
    """Yield each line, whether it is part of a code fence, and the open fence after it."""
    fence = ''
    for line in body.split('\n'):
        match = MARKDOWN_FENCE.match(line)
        in_code = bool(fence or match)
        if match:
            marker, tail = match.groups()
            if not fence:
                fence = marker
            elif marker[0] == fence[0] and len(marker) >= len(fence) and not tail.strip():
                fence = ''
        yield line, in_code, fence
