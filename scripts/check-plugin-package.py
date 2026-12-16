"""Pack Project Garden and exercise the extracted pg toolchain in an isolated Git repo."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[1]
PLUGIN = ROOT / 'tools' / 'paseo-plugin'
HOOKS = ('commit-msg', 'pre-commit', 'pre-merge-commit', 'pre-push')
SKILLS = json.loads((ROOT / 'spec/fixtures/toolchain.json').read_text(encoding='utf-8'))['skills']
WINDOWS = os.name == 'nt'


def installed_package(directory):
    npm = shutil.which('npm.cmd' if WINDOWS else 'npm')
    if not npm:
        raise SystemExit('npm is required to check the plugin package')
    packed = subprocess.check_output([npm, 'pack', '--offline', '--json', '--pack-destination',
                                      str(directory)], cwd=PLUGIN, encoding='utf-8')
    [artifact] = json.loads(packed)
    filename = artifact['filename']
    subprocess.run(['tar', '-xf', str(directory / filename), '-C', str(directory)], check=True)
    package = directory / 'package'
    manifest = json.loads((package / 'paseo-plugin.json').read_text(encoding='utf-8'))
    required = ['LICENSE', 'OVERVIEW.md', 'OVERVIEW.zh-CN.md', 'bundled/pgtool/__main__.py',
                manifest['icon'], *manifest['media']]
    for skill in SKILLS:
        required.append(f'bundled/skills/{skill}/SKILL.md')
    for item in required:
        if not (package / item).is_file() or not (package / item).stat().st_size:
            raise SystemExit(f'Missing or empty package file: {item}')
    return package


def check_toolchain(directory, package):
    profile = directory / 'profile with spaces'
    profile.mkdir()
    skills = profile / 'selected skills'
    skills.mkdir()
    repo = directory / 'trail journal'
    repo.mkdir()
    env = {key: value for key, value in os.environ.items()
           if not key.startswith(('PG_', 'PASEO_', 'GIT_', 'PYTHONPATH'))}
    env.update(
        HOME=str(profile), USERPROFILE=str(profile), PASEO_HOME=str(profile / '.paseo'),
        PATH=os.pathsep.join((str(Path(sys.executable).parent), env['PATH'])),
        PG_LANG='en', GIT_CONFIG_NOSYSTEM='1', GIT_TEMPLATE_DIR='',
        GIT_AUTHOR_NAME='Sample Contributor', GIT_AUTHOR_EMAIL='sample@example.invalid',
        GIT_COMMITTER_NAME='Sample Contributor', GIT_COMMITTER_EMAIL='sample@example.invalid',
    )

    def run(*args):
        return subprocess.check_output(args, cwd=repo, env=env, encoding='utf-8',
                                       stderr=subprocess.STDOUT)

    bundled = package / 'bundled'
    env['PYTHONPATH'] = str(bundled)
    run('git', 'init', '-q', '-b', 'main')
    run('git', 'commit', '--allow-empty', '-qm', 'chore: start the sample repository')
    run(sys.executable, '-m', 'pgtool', 'init', '--language', 'en')
    run(sys.executable, '-m', 'pgtool', 'toolchain', 'install', '--skills',
        str(bundled / 'skills'), '--dir', str(skills))
    del env['PYTHONPATH']
    for skill in SKILLS:
        if not (skills / skill / 'SKILL.md').is_file():
            raise SystemExit(f'Skill was not installed: {skill}')

    launcher = profile / '.local' / 'bin' / 'pg'
    command = launcher.with_suffix('.cmd') if WINDOWS else launcher
    run(str(command), 'hooks')
    hooks = repo / '.git' / 'hooks'
    for hook in HOOKS:
        if not (hooks / hook).is_file():
            raise SystemExit(f'Git hook was not installed: {hook}')
    # Git must actually invoke the launcher and return the diagnostic for an invalid subject.
    warning = run('git', 'commit', '--allow-empty', '-m', 'invalid sample subject')
    if 'Put one space after the ASCII colon: invalid sample subject' not in warning:
        raise SystemExit(f'Git did not report the expected commit message warning:\n{warning}')
    run(str(command), 'uninstall', '--yes')
    for path in (launcher, command, *(hooks / hook for hook in HOOKS), *skills.iterdir()):
        if path.exists() or path.is_symlink():
            raise SystemExit(f'Uninstall left a managed file: {path.relative_to(directory)}')
    run('git', 'commit', '--allow-empty', '-qm', 'invalid subject after cleanup')


def main():
    with TemporaryDirectory(prefix='projectgarden-package-') as temp:
        directory = Path(temp).resolve()
        try:
            check_toolchain(directory, installed_package(directory))
        except subprocess.CalledProcessError as error:
            raise SystemExit(error.output or str(error)) from error
    print('Verified standalone package, Git hook execution, and toolchain cleanup')


if __name__ == '__main__':
    main()
