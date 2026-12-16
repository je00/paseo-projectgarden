"""Configure release methods and targets and dispatch release commands."""
import argparse
from copy import deepcopy

from . import core as C
from . import delivery as D
from . import deploymode, releaserun
from . import land as L
from . import parse as P
from . import planstore as PS
from .i18n import translator, using

t = translator(__name__)


def parser(group):
    root = argparse.ArgumentParser(prog='pg release ' + group, allow_abbrev=False)
    actions = root.add_subparsers(dest='action', required=True)
    setter = actions.add_parser('set', allow_abbrev=False, help=t('Set project defaults or override one repository'))
    setter.add_argument('--repo', help=t('Repository name or label'))
    if group == 'mode':
        actions.add_parser('show', help=t('Show effective release settings'))
        actions.add_parser('template', help=t('Print a blank RELEASE.md template'))
        setter.add_argument('mode', choices=('none', 'manual', 'auto'))
        setter.add_argument('--command', help=t('Command for automatic release'))
    else:
        setter.add_argument('name')
        setter.add_argument('--prefix', required=True, help=t('Literal version tag prefix'))
        setter.add_argument('--path', action='append', help=t('Repeat for each path or ! exclusion'))
        setter.add_argument('--primary', action='store_true', help=t('Prefer this target for the displayed version'))
        remove = actions.add_parser('rm', allow_abbrev=False, help=t('Remove a release target'))
        remove.add_argument('name')
        remove.add_argument('--repo', help=t('Repository name or label'))
    return root, actions.choices


def guide_errors(repo, setting):
    return [f"{repo} RELEASE.md: {msg}" for msg in D.guide_problems(dict(C.REPOS).get(repo), setting)]


def show():
    for repo in C.CFG['repos']:
        setting = D.release(C.CFG, repo)
        label = {'auto': t('automatic'), 'manual': t('manual'), 'none': t('no release')}[setting['mode']]
        print(t('{repo}: {mode}', repo=repo['name'], mode=label), setting.get('command', ''))
        for problem in guide_errors(repo['name'], setting):
            print('  ' + problem)
        for target in setting['targets']:
            print('  ' + target['name'], target['tag_prefix'] + '*', ', '.join(target.get('paths', ['**'])),
                  t('(primary)') if target['primary'] else '')


def change(raw, args):
    row = raw
    if args.repo is not None:
        name = deploymode.mode_repo(raw['repos'], args.repo)
        row = next(r for r in raw['repos'] if r['name'] == name)
    setting = deepcopy(row.get('release', raw.get('release', {'mode': 'none'})))
    row['release'] = setting
    if args.group == 'mode':
        setting['mode'] = args.mode
        setting.pop('command', None)
        if args.command is not None:
            setting['command'] = args.command
    else:
        targets = setting.setdefault('targets', [])
        current = next((r for r in targets if r['name'] == args.name), None)
        if args.action == 'rm':
            if not current:
                raise ValueError(t('No release target named {name}', name=args.name))
            targets.remove(current)
            if not targets:
                del setting['targets']
        else:
            if current is None:
                current = {'name': args.name}
                targets.append(current)
            current['tag_prefix'] = args.prefix
            current.pop('paths', None)
            if args.path:
                current['paths'] = args.path
            if args.primary:
                for target in targets:
                    target.pop('primary', None)
                current['primary'] = True
    D.validate_release(setting)
    if args.group == 'mode' and args.mode == 'manual':
        errors = [error for repo in raw['repos'] if repo.get('release', raw.get('release')) is setting
                  for error in guide_errors(repo['name'], setting)]
        if errors:
            raise ValueError('\n'.join(errors))


def main(argv, config):
    if argv[:1] == ['status']:
        if not config:
            L.die(t('Run this command in a registered project'))
        C.load_config(config, read_only=True)
        try:
            return releaserun.status(argv[1:])
        except L.Stop as error:
            L.die(error.msg, error.code)
        except (ValueError, OSError) as error:
            L.die(str(error), 3)
    if not argv or argv[0] not in ('mode', 'target'):
        L.die(t('Use pg release mode or pg release target'))
    group = argv[0]
    args = parser(group)[0].parse_args(argv[1:])
    args.group = group
    try:
        if config:
            C.load_config(config, read_only=args.action in ('template', 'show'))
        if args.action == 'template':
            lang = PS.project_language(C.CFG.get('language') if config else None)
            with using(lang):
                print(t('# Release instructions\n') + ''.join('\n## %s\n' % title for title in P.RELEASE_SECTIONS[lang]),
                      end='')
            return
        if not config:
            L.die(t('Run this command in a registered project'))
        if args.action == 'show':
            return show()
        rc = deploymode.update_config(lambda raw: change(raw, args), t('docs(plan): set release configuration\n'))
        print(t('Release settings saved'))
        return rc
    except (ValueError, OSError) as error:
        L.die(str(error))
