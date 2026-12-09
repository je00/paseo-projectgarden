"""English help for commands whose implementation still uses legacy messages."""

GENERAL = """pg for Project Garden. Status comes from Git, sessions, and events.

  pg init [--name <project-name>] [--hooks] [--language en|zh] [--init-git]
  pg detach [--dry-run] [--purge-data] [--json] [--project <key>]
  pg status [--json]
  pg next [--json]
  pg take [<slug|alias>] [--over-limit <reason>] [--provider <provider>] [--model <model>] [--effort <level>]
  pg start <session> <branch> [--repo <repository>] [--over-limit <reason>]
  pg pause <slug|alias> --why "<reason>"
  pg brief [--step <slug> | --session <id>]
  pg req <add|confirm|order|list|show|body|rename|who|rm> …
  pg step <add|detail|after|list|show|body|scope|repos|unbranch|move|rename|rm> …
  pg inbox <add|list|show|respond|done|edit|reopen|rm> …
  pg idea <add|list|edit|order|rm> …
  pg plan <check|tidy|init|path|status|push|pull|sync|detach|ignore|restore|ignored|auto-adopt> …
  pg attach <add|list|show|path|rm|draft|promote|compact> …
  pg check [--all] [--force]
  pg reviewed [--by <reviewer>] [--note <summary>]
  pg land [<slug|alias>] [--dry-run]
  pg deploy [--dry-run] | --mark <commit> [--repo <repository>]
  pg deploy mode <show|set|template>
  pg review [--config <path>] [--steps] [--json] [--out <file>] [--no-fetch]
  pg review --mark [--config <path>]
  pg words
  pg hooks [--all | --extras] [--check [--json] | --remove [--json]]
  pg toolchain <status|install|refresh|dir>
  pg uninstall [--dry-run] [--purge-data] [--keep-hooks] [--json] [--yes]
  pg hook <commit-msg|pre-commit|git-pre-push|codex> …
  pg event <start|stop|waiting|error> --agent <name> --session <id> [--text <message>] [--cwd <directory>]
  pg groups [--config <path>] [--layers]
  pg graph [--json] [--req <requirement>] [--config <path>]
  pg step-data <slug> [--config <path>]
  pg project-data [--config <path>]
  pg refresh [--config <path>]
  pg models <show|set|list-set> …
  pg limit <show|set> …
  pg health [<group>…]
  pg quota [--json] | set | run
  pg real-info <sensitive-information-list>
  pg timezone <show|set> …
  pg --version

Run pg <command> --help for command options.
Projects are detected from the current repository. Use --project <key>,
--config <path>, or PG_CONFIG to select a managed project.
"""

HELP = {
    'health init': 'Usage: pg health init [--repo <repository>] [--finish [--levels warn|default]]',
    'health run': 'Usage: pg health run [<suite>…] [--only <item>] [--seed <number>] [--sample]',
    'health ratio': 'Usage: pg health ratio [<suite>…] [--repo <repository>]',
    'health measure': 'Usage: pg health measure [<suite>…] [--repo <repository>] [--project <project-key>]',
    'health base': 'Usage: pg health base [--repo <repository>]',
    'health set': 'Usage: pg health set <group>[/<metric>] (--enabled true|false | --level off|warn|block | --budget <key>=<seconds>) [--why <reason>] [--repo <repository>] [--project <project-key>]',
    'health show': 'Usage: pg health show [--json] [--project <project-key>]',
}

HELP.update({
    'land': """pg land [<slug|alias>] [--dry-run]

Merge the latest main into the step branch, run checks, merge to main, then
clean up. Pushes when origin tracks main. Run from the step worktree or specify
a step. Use --dry-run to preview the operations.""",
    'deploy': """pg deploy [--dry-run]
pg deploy --mark <commit> [--repo <repository>] [--dry-run]

Deploy main, record UTC deployment tags, and archive completed plan entries.
Tags are pushed for repositories whose main is tracked on origin.
Use --mark after a manual deployment. It defaults to the primary repository.
Use --dry-run to fetch and preview. Run pg deploy mode --help for settings.""",
    'deploy mode': """pg deploy mode <show|set|template>

  show       Show the effective mode for each repository.
  set        Set the project default or override a repository.
  template   Print a manual deployment template for DEPLOY.md.""",
    'deploy mode show': 'Usage: pg deploy mode show',
    'deploy mode set': """pg deploy mode set <auto|manual|none> [--repo <repository>]
                   [--command <command>] [--with <repository>]

Set the project default or use --repo for a repository override.
With auto, provide a deployment command or identify the repository running it.""",
    'deploy mode template': 'Usage: pg deploy mode template',
})
