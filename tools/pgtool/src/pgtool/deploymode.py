"""Deployment configuration shared by the CLI and guided setup."""
import argparse
import json
import os
import shlex

from . import core as C
from . import delivery as D
from . import githistory as G
from . import land as L
from . import managedplan as MP
from . import parse as P
from . import planfiles as PF
from . import planstore as PS
from . import planwrite as W
from .progress import say
from .i18n import translator, using

t = translator(__name__)

MODE_LABELS = {'auto': 'automatic', 'manual': 'manual', 'none': 'no deployment'}


def _show_mode():
    deployment = C.deploy_config()
    labels = {'run': MODE_LABELS['auto'], 'unset': 'unset', **MODE_LABELS}
    for repo, role in deployment['roles'].items():
        if role.startswith('with:'):
            label = t('automatic (follows {role})', role=role.removeprefix('with:'))
        else:
            label = t(labels[role])
        scope = D.scope(C.CFG, C.repo_cfg(repo))
        how = {'local': t('local'), 'shared': t('shared'), None: t('shared (legacy tags)')}
        say(t('%s: %s') % (repo, label) + ' · ' + how[scope])
    if deployment['bad']:
        L.die(t('Invalid deployment configuration:\n') + '\n'.join(deployment['bad']))


def mode_repo(repos, value):
    name = P.deploy_repo(repos, value)
    if name is None:
        L.die(t('Repository "{value}" not found. Use its name or label', value=value))
    return name


def _automatic_setting(args, repo, repos, current_roles):
    command = args.command
    if command is not None and not command.strip():
        L.die(t('Deployment command is empty. Supply it with --command <command>'))
    if args.follow is None:
        if command is None:
            L.die(t(
                'Automatic deployment requires --command <command> or --with <repository> to follow a repository with a command',
            ))
        if repo is not None:
            return command
        if len(repos) != 1:
            L.die(t(
                'For a project with several repositories, use --with <repository> to select the one that runs the default '
                'deployment command',
            ))
        lead = repos[0]['name']
    else:
        if repo is not None and command is not None:
            L.die(t('For a single repository setting, choose either --command or --with'))
        lead = mode_repo(repos, args.follow)
    if lead == repo:
        L.die(t('Repository {repo} cannot follow itself. Configure its deployment command with --command <command>', repo=repo))
    if command is not None:
        next(r for r in repos if r['name'] == lead)['deploy'] = command
    elif current_roles.get(lead) != 'run':
        L.die(t(
            'Repository {lead} has no deployment command. Configure it first with pg deploy mode set auto --repo {quoted} '
            '--command <command>',
            lead=lead, quoted=shlex.quote(lead),
        ))
    return {'with': args.follow if args.follow is not None else lead}


def _mode_change(args, raw):
    if args.mode != 'auto' and (args.command is not None or args.follow is not None):
        L.die(t('--command and --with require auto mode'))
    cfg = C.defaults(raw, C.ROOT)
    repos = cfg['repos']
    current = C.deploy_config(cfg)
    repo = mode_repo(repos, args.repo) if args.repo is not None else None
    target = raw if repo is None else next(r for r in repos if r['name'] == repo)
    if args.scope:
        target['deploy_scope'] = args.scope
    elif D.scope(raw, target) is None and 'deploy' not in target and 'deploy' not in raw:
        if repo is None and any('deploy' in r and 'deploy_scope' not in r for r in repos):
            # A new project default must not silently migrate existing per-repository tag writers.
            for row in repos:
                if 'deploy' not in row:
                    row.setdefault('deploy_scope', 'shared')
        else:
            target['deploy_scope'] = 'shared'
    if args.mode == 'auto':
        value = _automatic_setting(args, repo, repos, current['roles'])
    else:
        value = {'manual': True} if args.mode == 'manual' else True
    target['deploy'] = value
    deployment = C.deploy_config(C.defaults(raw, C.ROOT))
    problems = [p for p in deployment['bad'] if p not in current['bad']]
    if args.mode == 'manual':
        affected = [repo] if repo is not None else [r['name'] for r in repos if 'deploy' not in r]
        if any(deployment['roles'][name] != 'manual' for name in affected):
            problems = deployment['bad']
    if problems:
        L.die(t('Invalid deployment configuration:\n') + '\n'.join(problems))
    if args.scope == 'local':
        for row in repos:
            name = row['name']
            if D.scope(raw, row) == 'local' and D.scope(C.CFG, C.repo_cfg(name)) != 'local':
                sources = (dict(C.REPOS)[name], C.mirror(name))
                records = [entry for path in sources if os.path.isdir(path) for entry in G.markers(path)]
                if records:
                    D.save_markers(C.MANAGED.state, name, records)


def update_config(change, message):
    project = C.MANAGED
    with W.Lock(W.Repo()):
        PF.recover(project)
        PF.require_idle(project)
        base = PF.verify_head(project)
        files = PF.tree(project, base)
        raw = json.loads(files['config.json'])
        change(raw)
        if raw == json.loads(files['config.json']):
            return 0
        after = json.dumps(raw, ensure_ascii=False, indent=2) + '\n'
        return MP.outcome(MP.commit(project, base, files, {'config.json': after}, message))


def _set_mode(args):
    rc = update_config(lambda raw: _mode_change(args, raw), t('docs(plan): set deployment mode\n'))
    repo = mode_repo(C.CFG['repos'], args.repo) if args.repo is not None else None
    scope = t('Project default') if repo is None else t('Repository {repo} ', repo=repo)
    say(t('{scope} set to {MODE_LABELS}', scope=scope, MODE_LABELS=t(MODE_LABELS[args.mode])))
    return rc


def mode_parser():
    parser = argparse.ArgumentParser(prog='pg deploy mode', description=t('View or configure deployment mode.'))
    actions = parser.add_subparsers(dest='action', required=True)
    actions.add_parser('show', help=t('Show the effective deployment mode for each repository'))
    setter = actions.add_parser('set', help=t('Configure deployment mode'), allow_abbrev=False,
                                description=t(
                                    'Set the project default when no repository is specified. Repository settings take '
                                    'precedence.',
                                ))
    setter.add_argument('mode', choices=MODE_LABELS, help=t('auto for automatic, manual for manual, none for no deployment'))
    setter.add_argument('--repo', metavar=t('repository'), help=t('Name or label of the repository to configure'))
    scopes = setter.add_mutually_exclusive_group()
    scopes.add_argument('--local', dest='scope', action='store_const', const='local', help=t('Keep deployment records on this machine'))
    scopes.add_argument('--shared', dest='scope', action='store_const', const='shared', help=t('Share markers outside the tag namespace'))
    setter.add_argument('--command', metavar=t('command'), help=t('Command for automatic deployment'))
    setter.add_argument('--with', dest='follow', metavar=t('repository'),
                        help=t(
                            'Repository that runs the automatic deployment command. Required when setting the default for '
                            'multiple repositories',
                        ))
    actions.add_parser('template', help=t('Print a blank template to complete and save as DEPLOY.md in the repository root'))
    return parser, actions.choices


def mode(argv, config):
    parser, _ = mode_parser()
    args = parser.parse_args(argv)
    try:
        if args.action == 'template':
            if config:
                C.load_config(config, read_only=True)
            lang = PS.project_language(C.CFG.get('language') if config else None)
            with using(lang):
                print(t('# Deployment instructions\n') + ''.join('\n## %s\n' % title for title in P.DEPLOY_SECTIONS[lang]),
                      end='')
            return
        if not config:
            L.die(t('Project configuration not found. Run from a registered project or use --config <path>'))
        C.load_config(config)
        if args.action == 'show':
            _show_mode()
        else:
            return _set_mode(args)
    except (OSError, ValueError) as e:
        L.die(t('Could not read or write project configuration ({e})', e=e))
