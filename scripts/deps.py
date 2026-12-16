#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Check internal import directions across pgtool modules.

Prints a JSON list of layer violations (consumed via `cmd` by arch/deps in .health.json).

Modules are organized into four layers and may only import from lower layers or the same layer.
Modules in the standalone layer must not import other package modules (except __version__),
unless the (module, part) pair is explicitly listed in PARTS for a module split across files:
  standalone  parse agents sessiontree commitmsg bigfiles gitrefs stamps progress quota health health_* effort mdview words landfacts reviewpatch data_paths
              oscompat provides standard-library OS primitives to every layer.
              Commit-message hooks and code health must remain extractable; health_* modules
              (health_config, health_count, health_compare, health_fork, health_times, health_own,
              health_runner, health_standard) may only import along edges in PARTS; quota shares
              performance-core detection with health_times; stamps tracks tree-based push stamps;
              gitrefs selects the main ref; progress prints 1-minute keepalives; effort reads/writes start records; mdview renders
              board Markdown; words holds status phrasing tables.
  data        delivery releasefacts clock inbox inboxcard core docrefs rules layout layoutgit githistory models modellist planstore stepstate testduration attachments
              Reads Git, plans, and sessions without touching hooks, views, or CLI commands.
  feature     deploymode release releaserun groups hooks review steps cost worker ui ui_parts ui_charts ui_shell how query graph planedit
              planwrite reqremove stepremove blockview docview take land deploy deprepos checks reviews push seats
              modelpage planfiles plansync managedplan health_command health_reporting health_calibration health_measure projectdata
              toolchain uninstall detach attachstore plancompact
  entry       board cli plancommand attachcommand __main__

Late imports inside functions are checked as well. Any new module must be added to LAYERS;
unassigned modules are reported as violations.
"""
import ast
import json
import os

LAYERS = {'parse': 0, 'agents': 0, 'commitmsg': 0, 'bigfiles': 0, 'health': 0, 'health_times': 0, 'health_own': 0, 'health_config': 0, 'health_count': 0, 'health_compare': 0, 'health_fork': 0, 'health_runner': 0, 'health_standard': 0, 'effort': 0, 'mdview': 0, 'words': 0, 'stamps': 0, 'progress': 0, 'landfacts': 0, 'reviewpatch': 0, 'clock': 1, 'inbox': 1, 'core': 1, 'docrefs': 1, 'rules': 1, 'layout': 1, 'models': 1, 'modellist': 1, 'layoutgit': 1, 'githistory': 1,
          'hooks': 2, 'review': 2, 'steps': 2, 'worker': 2, 'ui': 2, 'ui_parts': 2, 'ui_charts': 2, 'ui_shell': 2, 'how': 2, 'query': 2, 'planedit': 2, 'planwrite': 2, 'cost': 2, 'take': 2, 'land': 2, 'checks': 2, 'deprepos': 2, 'deploy': 2, 'reviews': 2, 'push': 2, 'seats': 2, 'modelpage': 2,
          'planstore': 1, 'stepstate': 1, 'testduration': 1, 'projectdata': 2, 'planfiles': 2, 'plansync': 2, 'managedplan': 2, 'health_command': 2, 'health_reporting': 2, 'health_calibration': 2, 'health_measure': 2, 'graph': 2,
          'quota': 0, 'data_paths': 0, 'sessiontree': 0, 'blockview': 2, 'docview': 2, 'toolchain': 2, 'uninstall': 2,
          'reqremove': 2, 'stepremove': 2, 'detach': 2, 'gitrefs': 0, 'planindex': 1, 'deploylist': 1,
          'attachments': 1, 'inboxcard': 1, 'attachstore': 2, 'plancompact': 2, 'oscompat': 0, 'oscompat_win': 0,
          'delivery': 1, 'releasefacts': 1, 'groups': 2, 'release': 2, 'releaserun': 2, 'deploymode': 2,
          'board': 3, 'cli': 3, 'plancommand': 3, 'attachcommand': 3, '__main__': 3}
NAMES = ['standalone', 'data', 'feature', 'entry']
# Allowed (module, part) edges within the standalone layer: health uses its split parts,
# config/count use times and own, compare uses config/times, fork uses compare/config, etc.
PARTS = {('agents', 'sessiontree'),
         ('health', 'health_times'), ('health', 'health_own'), ('health', 'health_config'), ('health', 'health_count'), ('health', 'health_compare'),
         ('health', 'gitrefs'), ('health_fork', 'gitrefs'),
         ('health', 'health_fork'), ('health_config', 'health_own'), ('health_config', 'health_times'), ('health_count', 'health_own'),
         ('health_count', 'health_times'), ('health_compare', 'health_config'), ('health_compare', 'health_times'), ('health_fork', 'health_compare'),
         ('health_fork', 'health_config'), ('health', 'health_standard'),
         ('health_standard', 'health_runner'), ('health_standard', 'health_times'), ('health_standard', 'health_compare'),
         ('health_standard', 'health_config'), ('health_standard', 'health_count'),
         ('health_runner', 'health_times'), ('health_runner', 'health_config'), ('health_runner', 'health_count'), ('health_runner', 'health_fork'),
         ('health_standard', 'quota'), ('health_runner', 'quota'), ('quota', 'health_times'),
         ('effort', 'data_paths'), ('landfacts', 'data_paths'),
         ('health_times', 'data_paths'),
         ('health_standard', 'data_paths'), ('quota', 'data_paths'), ('oscompat', 'oscompat_win')}
PKG = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'tools', 'pgtool', 'src', 'pgtool'))


def imported(path):
    """Return internal package names imported by path (relative or pgtool.* imports)."""
    with open(path, encoding='utf-8') as f:
        tree = ast.parse(f.read(), path)
    out = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.ImportFrom):
            mod = (node.module or '').split('.')
            if node.level == 1:
                out.update([mod[0]] if mod[0] else [a.name for a in node.names])
            elif node.level == 0 and mod[0] == 'pgtool':
                out.update([mod[1]] if len(mod) > 1 else [a.name for a in node.names])
        elif isinstance(node, ast.Import):
            out.update(a.name.split('.')[1] for a in node.names if a.name.startswith('pgtool.'))
    return out


def main():
    modules = sorted(n[:-3] for n in os.listdir(PKG) if n.endswith('.py') and n != '__init__.py')
    bad = []
    for mod in modules:
        if mod not in LAYERS:
            bad.append('%s has no layer (add it to LAYERS in scripts/deps.py)' % mod)
            continue
        for dep in sorted(imported(os.path.join(PKG, mod + '.py')) & set(modules)):
            if dep == 'oscompat' and mod != 'oscompat_win':
                continue
            if dep in LAYERS and (LAYERS[mod] == 0 or LAYERS[dep] > LAYERS[mod]) and (mod, dep) not in PARTS:
                bad.append('%s -> %s (%s -> %s)' % (mod, dep, NAMES[LAYERS[mod]], NAMES[LAYERS[dep]]))
    print(json.dumps(bad, ensure_ascii=False))


if __name__ == '__main__':
    main()
