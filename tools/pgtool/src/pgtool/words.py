# -*- coding: utf-8 -*-
"""pg 的状态词、状态说明和项目数据页提醒。"""

from .i18n import translator

t = translator(__name__)
legacy = translator(__name__, fixed='zh')

MARK_GROUPS = (('step', 'Steps'), ('req', 'Requirements'), ('mark', 'Progress indicators'), ('need', 'Owner actions'))

# (组, 键, 名字, 短说明)
MARKS = (
    ('step', 'needs-details', 'Registered', 'Step recorded in the plan'),
    ('step', 'ready', 'Detailed', 'Step details are complete'),
    ('step', 'in-progress', 'Started', 'Work has started'),
    ('step', 'merged', 'Merged', 'All branches are merged'),
    ('step', 'deployed', 'Deployed', 'Step deployed'),
    ('step', 'live', 'Released', 'All affected packages released'),
    ('req', 'to-clarify', 'Needs clarification', 'Questions are still open'),
    ('req', 'clarified', 'Confirmed', 'Intent confirmed'),
    ('req', 'in-development', 'In development', 'At least one step has started'),
    ('req', 'live', 'Released', 'Requirement released'),
    ('mark', 'action-needed', 'Action needed', 'Waiting for you'),
    ('mark', 'merge-failed', 'Merge failed', 'Session needs to fix the failure'),
    ('mark', 'session-idle', 'Session idle', 'The matched session is inactive'),
    ('mark', 'stopped-unmerged', 'Stopped without merging', 'The step is still claimed and its branch is unmerged'),
    ('mark', 'paused', 'Paused', 'No session is handling this step'),
    ('mark', 'merging', 'Merging', 'Merge is running'),
    ('mark', 'in-review', 'Awaiting review', 'Waiting for a review record'),
    ('mark', 'developing', 'In development', 'Session is working'),
    ('need', 'wait', 'Waiting on you', 'Action for you'),
)
MARK = {(g, k): w for g, k, w, *_ in MARKS}
STEP_CELLS = tuple(k for g, k, *_ in MARKS if g == 'step')
REQ_STATES = tuple(k for g, k, *_ in MARKS if g == 'req')
PROGRESS_MARKS = tuple(k for g, k, *_ in MARKS if g == 'mark')
SESSION_WORD = {'busy': 'Session active', 'wait': 'Session waiting for you', 'idle': 'Session idle', 'none': 'No session'}

def session_word(key):
    return t(SESSION_WORD[key])


def session_key(state):
    """会话事实在命令和看板中的键。"""
    return 'wait' if state == 'waiting' else state or 'none'


COMPLETION = {('step', 'live'), ('req', 'live'), ('branch', 'done')}
COMPLETED_STEP = 'Completed'


def step_cells(no_deploy=False, no_release=True):
    return tuple(key for key in STEP_CELLS if not (no_deploy and no_release and key == 'merged')
                 and not ((no_deploy or no_release) and key == 'deployed'))


# ---------- 给代理看的那层 ----------

GROUPS = (('branch', 'Branch'), ('line', 'Work stream'), ('other', 'Other'))

# (组, 键, 说法, 什么意思, 怎么算的)
TABLE = (
    ('branch', 'unknown', 'Unknown', "The branch was not found on a remote, in a worktree, or in main's merge history.",
     'It may never have been opened, or it may have been fast-forwarded and deleted. Steps with missing branches may need manual reconciliation.'),
    ('branch', 'doing', 'Open', 'The branch exists and has yet to merge into main.',
     'The branch exists on a remote or in a local worktree.'),
    ('branch', 'merged', 'Merged', 'This branch has merged into main.',
     'Main contains a merge commit for the branch.'),
    ('branch', 'deployed', 'Deployed', 'This branch is deployed.',
     'Its merge is included in the latest deployment.'),
    ('branch', 'done', 'Released', 'The branch has reached its final stage.',
     'All required release targets include the merge.'),
    ('line', 'busy', 'Working', 'The session is active.',
     'The agent runtime reports that the matching session is busy.'),
    ('line', 'wait', 'Waiting', 'The session is waiting for a response or permission.',
     'The idle session received a waiting event within 24 hours.'),
    ('line', 'wait_owner', 'Waiting on you', 'An item needs your action.',
     'A pending inbox item references this step or its requirement.'),
    ('line', 'merge', 'Ready to merge', 'The branch has been pushed and is waiting to merge into main.',
     'The session is idle and has an unmerged branch on the remote.'),
    ('line', 'write', 'Working locally', 'Work has yet to be pushed.',
     'The session is idle and its unmerged branch exists only in a local worktree.'),
    ('line', 'idle', 'Idle', 'There is no current work.',
     'The session is idle, has no unmerged branches, and is waiting for no one.'),
    ('other', 'needs', 'Needs you', 'Items requiring your attention or action.',
     'Includes inbox items, sessions waiting for you, and reconciliation findings.'),
    ('other', 'stale', 'Needs reconciliation', 'Plan and repository discrepancies that need attention.',
     'Reconciliation finds unregistered pushes, unchecked pushes to main, missing hooks, invalid plan files, and steps with missing branches. Findings disappear after they are fixed.'),
    ('other', 'resolved', 'To digest', 'You responded to the request or marked the task done.',
     'The plan keeps the complete outcome until a planning session records it and removes the item.'),
    ('other', 'coding', 'Coding', 'The active count and limit for work streams with unmerged branches.',
     'Each stream holding an unmerged branch counts. pg take enforces the limit.'),
    ('other', 'health_ok', 'Passed', 'The enabled metrics in this group are within their limits.',
     'pg refresh checks code health in a separate checkout when main or the configured levels change.'),
    ('other', 'health_red', 'Blocking', 'A blocking metric exceeded its limit or could not be measured, so the check failed.',
     'Fix the listed metrics. If the baseline needs to be relaxed, explain why in the commit message.'),
    ('other', 'health_miss', 'Unmeasured', 'The metric produced no value in this run.',
     'Measurement failed or data was missing, such as test timings.'),
    ('other', 'tighten', 'Can tighten', 'A metric improved enough to tighten its baseline.',
     'Reviews list baselines that can be tightened.'),
    ('other', 'warn', 'Warning', 'Warning metrics report missing values or limit violations.',
     'Project configuration controls each metric level and which groups are enabled.'),
    ('other', 'effort', 'Effort', 'The model and reasoning effort recorded when work began.',
     'pg step show reports when actual settings differ from the starting recommendation or when they were not recorded.'),
)

WORD = dict(MARK)
WORD['step', 'candidate'] = 'Candidate'
WORD.update({(g, k): w for g, k, w, *_ in TABLE})


def of(group):
    """一组的 {键: 说法}。"""
    return {k: legacy(w) for (g, k), w in WORD.items() if g == group}


def word(group, key, no_deploy=False, no_release=True):
    if no_release and (group, key) in COMPLETION:
        if no_deploy:
            return t(COMPLETED_STEP if group == 'step' else 'Complete')
        return t('Deployed')
    return t(WORD[(group, key)])


def requirement(state, steps, project):
    flags = [all(row[key] for row in steps) if steps else project[key] for key in ('no_deploy', 'no_release')]
    return word('req', state, *flags)


def rows():
    """两层合起来，每条 (层, 组, 键, 说法)：说法表每条都标了层。"""
    return [('owner', g, k, legacy(w)) for g, k, w, *_ in MARKS] + [('agent', g, k, legacy(w)) for g, k, w, *_ in TABLE]


def text():
    """打印需求和步的状态，以及命令输出的说法。"""
    out = [t('Board terminology (requirements, steps, and progress indicators):')]
    for g, gname in MARK_GROUPS:
        labels = t(', ').join(t('{label} ({detail})', label=t(w), detail=t(s)) for gg, k, w, s, *_ in MARKS if gg == g)
        out.append(t('  {group}: {labels}', group=t(gname), labels=labels))
    out.append(t('  Candidates are listed outside the step track.'))
    out.append(t('  Steps without deployment or release have four stages. The final stage is {label}.',
                 label=word('step', 'live', no_deploy=True)))
    out.append('')
    out.append(t('Agent-facing terminology (used by pg):'))
    for g, gname in GROUPS:
        out.append('  ' + t(gname))
        for gg, k, w, mean, how in TABLE:
            if gg == g:
                out.append(t('    {label}: {meaning} How it is calculated: {rule}', label=t(w), meaning=t(mean), rule=t(how)))
    return '\n'.join(out)


def reminder_details(facts):
    grouped = {}
    for kind, name, *context in facts:
        limit = context[0] if context else None
        grouped.setdefault((kind, limit), []).append(name)
    return [{'kind': kind, 'names': names, 'limit': limit} for (kind, limit), names in grouped.items()]
