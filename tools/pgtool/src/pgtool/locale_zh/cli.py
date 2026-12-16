"""Simplified Chinese messages for pgtool.cli."""

MESSAGES = {
    'Awaiting release': '待发布',
    'Hooks are installed': '钩子都装好了',
    'Registered "{project}". Plan: {path}': '已接入「{project}」，计划在 {path}',
    'Test health is off by default. Run pg health init to configure it.': '测试健康默认关闭。要配置请运行 pg health init。',
    'Usage: pg groups [--config <path>] [--layers] (outputs grouped JSON)': '用法：pg groups [--config <路径>] [--layers]，输出分组数据 JSON',
    'Usage: pg graph [--json] [--req <requirement>] [--config <path>]': '用法：pg graph [--json] [--req <需求>] [--config <路径>]，查看步骤依赖图',
    'Usage: pg step-data <slug-or-alias> [--config <path>] (outputs step detail JSON)': '用法：pg step-data <短名或别名> [--config <路径>]，输出一步详情 JSON',
    'Usage: pg project-data [--config <path>] (outputs project JSON)': '用法：pg project-data [--config <路径>]，输出一个项目的 JSON',
    'Usage: pg refresh [--json] [--config <path>] (runs project background tasks once)': '用法：pg refresh [--json] [--config <路径>]，跑一轮项目后台工作',
    'Use only one of --project and --config': '--project 和 --config 只写一个',
    'No managed project matches --project': '找不到 --project 指定的托管项目',
    '--config requires a project configuration path': '--config 需要项目配置路径',
    'Unsupported top-level key health. Set health levels in repos[].health': '托管配置顶层有不认的键 health，档位写在 repos[].health',
    'Could not read project groups ({error})': '读不了项目分组（{error}）',
    'Project configuration not found. Use --config <path>': '找不到项目配置，用 --config <路径> 指定',
    ', possible slugs: ': '，候选短名：',
    'No step matches "{step}"{hint}': '没有对上「{step}」这一步{hint}',
    'No requirement matches "{ref}"{suggestion}': '没有对上「{ref}」这条需求{suggestion}',
    ', ': '、',
    'Could not read step details ({error})': '读不了步的详情（{error}）',
    'Could not read project data ({error})': '读不了项目数据（{error}）',
    'Plan sync pending: {error}': '计划待同步：{error}',
    'Removal of automatic health candidates is awaiting sync': '自动健康候选的删除待同步',
    'Could not remove automatic health candidates: {error}': '删除自动健康候选失败：{error}',
    'Could not start background ratio measurement: {error}': '启动后台测量比例失败：{error}',
    'Project refresh failed: {error}': '刷新项目失败：{error}',
    'A refresh is already running. Skipping.': '已有一轮刷新在跑，跳过。',
    'Project refresh complete.': '项目刷新完成。',
    'Duplicate JSON key {key!r}': 'JSON 里 {key!r} 重复',
    'Read the model table and cached list, or write model table entries from the interface.': '读取模型表和缓存名单，或给界面写回模型表。',
    'Output the model table as JSON': '输出模型表 JSON',
    'Update model table entries': '在界面上改一格或几格',
    'Sync the model list from standard input as JSON': '从标准输入同步模型名单 JSON',
    'Treat input as a complete provider snapshot': '按完整快照同步，未列出的提供方标为不可用',
    'project': '项目短名',
    'Use a project override. Omit to use the local default table': '指定项目覆盖，省略时用本机默认表',
    'JSON object mapping entry keys to values. Use null to remove a project override': '格键到行值的 JSON 对象，项目覆盖用 null 撤回一格',
    'Could not read or write the model list ({error})': '读写模型名单失败（{error}）',
    'No such project {project!r}': '没有这个项目 {project!r}',
    'Could not parse the model table changes ({error})': '读不了改格子的 JSON（{error}）',
    'Provide a nonempty JSON object of model table changes': '改格子要给一个非空 JSON 对象',
    'Could not read or write the model table ({error})': '读写模型表失败（{error}）',
    'Could not update model table entry {key!r}: {reason}': '模型表的格 {key!r} 没改成，{reason}',
    'Could not read project configuration ({error})': '读不了项目配置（{error}）',
    'Small fixes': '零碎修补',
    'Candidates': '候选',
    'Usage: pg real-info <sensitive-information-list>': '用法：pg real-info <真实信息清单>',
    'pg: Cannot read sensitive-information list {path} ({error})': 'pg：真实信息清单读不到：{path}（{error}）',
    'pg: Sensitive-information list {path} is empty (only blank lines or comments)': 'pg：真实信息清单 {path} 里一个词也没有（只有空行、注释）',
    'Run pg real-info inside a Git repository': 'pg real-info 要在 git 仓库里跑',
    (
        'pg: Cannot read project configuration ({error}). Push to {branches} rejected because check '
        'requirements could not be determined. Fix the configuration and retry.'
    ): (
        'pg：读不了项目配置（{error}），推 {branches} 不放行（无法确认检查要求）。请修复配置后重试。'
    ),
    (
        'pg: Cannot read project configuration. Allowing this commit without domain document validation '
        '({kind}: {error})\n'
    ): (
        'pg：读不了项目配置，查域文档格式这次放行（{kind}: {error}）\n'
    ),
    'pg: Domain document validation failed ({kind}: {error}). Allowing this commit.\n': 'pg：查域文档格式时自己出错了，这次放行（{kind}: {error}）\n',
    'Cannot read the managed project index for this repository': '这个仓库的托管项目索引读不到',
    'Hooks are up to date': '钩子都对',
    'Found {count} hook issues. {fix}': '有 {count} 处不对，{fix}',
    'Run pg hooks to install': '跑 pg hooks 装上',
    'Follow the instructions above for core.hooksPath': 'core.hooksPath 那条照上面的修法改（pg hooks 不替你取消）',
    'Hooks are up to date. No changes made': '钩子都对，没改',
    'Usage: pg version or pg --version': '用法：pg version 或 pg --version',
    'Usage: pg init [--name <project-name>] [--hooks] [--language en|zh] [--init-git]': '用法：pg init [--name <项目名>] [--hooks] [--language en|zh] [--init-git]',
    'Usage: pg detach [--dry-run] [--purge-data] [--json] [--project <key>]': '用法：pg detach [--dry-run] [--purge-data] [--json] [--project <项目键>]',
    'Usage: pg plan detach [--dry-run] [--purge-data] [--json] [--project <key>]': '用法：pg plan detach [--dry-run] [--purge-data] [--json] [--project <项目键>]',
    'Usage: pg words': '用法：pg words',
    'Usage: {arguments}': '用法：{arguments}',
    'Usage: pg hook commit-msg <message-file> [--warn]': '用法：pg hook commit-msg <提交说明文件> [--warn]',
    'Usage: pg hook pre-commit [--merge] [--config <path>]': '用法：pg hook pre-commit [--config <路径>]',
    'Usage: pg hook git-pre-push [--config <path>] < <push-refs>': '用法：pg hook git-pre-push [--config <路径>] < <推送引用列表>',
    'Usage: pg next [--json]': '用法：pg next [--json]',
    'Usage: pg pause <slug-or-alias> --why "<reason>"': '用法：pg pause <步短名或旧别名> --why "<原因>"',
    'Usage: pg reviewed [--by "<reviewer>"] [--note "<summary>"]': '用法：pg reviewed [--by "<谁审的>"] [--note "<一句>"]',
    'Usage: pg brief [--step <slug> | --session <id>]': '用法：pg brief [--step <步名> | --session <编号>]',
    'Usage: pg status [--json]': '用法：pg status [--json]',
    'Usage: pg hooks [--all | --extras] [--check [--json] | --remove [--json]]': '用法：pg hooks [--all | --extras] [--check [--json] | --remove [--json]]',
    'Usage: pg toolchain <status|install|refresh|dir>': '用法：pg toolchain <status|install|refresh|dir>',
    'Usage: pg toolchain {command} {arguments}': '用法：pg toolchain {command} {arguments}',
    'Usage: pg uninstall [--dry-run] [--purge-data] [--keep-hooks] [--json] [--yes]':
        '用法：pg uninstall [--dry-run] [--purge-data] [--keep-hooks] [--json] [--yes]',
    'Claude Code session hooks have been removed. Run pg hooks to clean up old entries': 'Claude Code 会话钩子已移除，请运行 pg hooks 清理旧条目',
    'Unknown hook: {name!r}': '未知钩子：{name!r}',
    'Usage: pg hook codex <event-json> [--config <path>]': '用法：pg hook codex <事件JSON> [--config <路径>]',
    'Usage: pg {command} {arguments}': '用法：pg {command} {arguments}',
    'Usage: pg step show <slug|alias> [--json|--body]': '用法：pg step show <短名|别名> [--json|--body]',
    '--agent <name> --session <id> [--text <message>] [--cwd <directory>]': '--agent <名> --session <编号> [--text <一句>] [--cwd <目录>]',
    'Usage: pg event ': '用法：pg event ',
    ' …\nRun pg {group} <command> --help for arguments.': ' …\n用 pg {group} <子命令> --help 查看参数。',
    'Usage: pg {group} <{commands}>{tail}': '用法：pg {group} <{commands}>{tail}',
    'This repository has not been added to Project Garden. Run pg plan init or pg req add to add it': '这个仓库还没接入 Project Garden，用 pg plan init 或 pg req add 接入',
    (
        'pg for Project Garden. Status comes from Git, sessions, and events.\n'
        '\n'
        '  pg init [--name <project-name>] [--hooks] [--language en|zh] [--init-git]\n'
        '  pg detach [--dry-run] [--purge-data] [--json] [--project <key>]\n'
        '  pg status [--json]\n'
        '  pg next [--json]\n'
        '  pg take [<slug|alias>] [--over-limit <reason>] [--provider <provider>] [--model <model>] '
        '[--effort <level>]\n'
        '  pg start <session> <branch> [--repo <repository>] [--over-limit <reason>]\n'
        '  pg pause <slug|alias> --why "<reason>"\n'
        '  pg brief [--step <slug> | --session <id>]\n'
        '  pg req <add|confirm|order|list|show|body|rename|who|rm> …\n'
        '  pg step <add|detail|after|list|show|body|scope|repos|unbranch|move|rename|rm> …\n'
        '  pg inbox <add|list|show|respond|done|edit|reopen|rm> …\n'
        '  pg idea <add|list|edit|order|rm> …\n'
        '  pg plan <check|tidy|init|path|status|push|pull|sync|detach|ignore|restore|ignored|auto-adopt> …\n'
        '  pg attach <add|list|show|path|rm|draft|promote|compact> …\n'
        '  pg check [--all] [--force]\n'
        '  pg reviewed [--by <reviewer>] [--note <summary>]\n'
        '  pg land [<slug|alias>] [--dry-run]\n'
        '  pg deploy [--mark <commit> [--repo <repository>]] [--local | --shared] [--dry-run]\n'
        '  pg deploy mode <show|set|template>\n'
        '  pg release status [--json]\n'
        '  pg release [--repo <repository>] [--dry-run | --mark <tag> [--target <name>]]\n'
        '  pg release mode <show|set|template> | target <set|rm>\n'
        '  pg review [--config <path>] [--steps] [--json] [--out <file>] [--no-fetch]\n'
        '  pg review --mark [--config <path>]\n'
        '  pg words\n'
        '  pg hooks [--all | --extras] [--check [--json] | --remove [--json]]\n'
        '  pg toolchain <status|install|refresh|dir>\n'
        '  pg uninstall [--dry-run] [--purge-data] [--keep-hooks] [--json] [--yes]\n'
        '  pg hook <commit-msg|pre-commit|git-pre-push|codex> …\n'
        '  pg event <start|stop|waiting|error> --agent <name> --session <id> [--text <message>] [--cwd '
        '<directory>]\n'
        '  pg groups [--config <path>] [--layers]\n'
        '  pg graph [--json] [--req <requirement>] [--config <path>]\n'
        '  pg step-data <slug> [--config <path>]\n'
        '  pg project-data [--config <path>]\n'
        '  pg refresh [--config <path>]\n'
        '  pg models <show|set|list-set> …\n'
        '  pg limit <show|set> …\n'
        '  pg health [<group>…]\n'
        '  pg quota [--json] | set | run\n'
        '  pg real-info <sensitive-information-list>\n'
        '  pg timezone <show|set> …\n'
        '  pg --version\n'
        '\n'
        'Run pg <command> --help for command options.\n'
        'Projects are detected from the current repository. Use --project <key>,\n'
        '--config <path>, or PG_CONFIG to select a managed project.\n'
    ): (
        'pg 是 Project Garden 的命令行。进度来自 Git、会话和事件。\n'
        '\n'
        '  pg init [--name <项目名>] [--hooks] [--language en|zh] [--init-git]  接入项目，建立托管计划\n'
        '  pg detach [--dry-run] [--purge-data] [--json] [--project <项目键>]  取消接入，默认保留本机计划\n'
        '  pg status [--json]                         查看需求、步、进行中的记号、位子和待办事项\n'
        '  pg groups [--config <路径>] [--layers]     给插件取分组 JSON，带 --layers 给总览、项目和需求\n'
        '  pg graph [--json] [--req <需求>] [--config <路径>]  按波次查看步骤依赖和范围重叠\n'
        '  pg step-data <步> [--config <路径>]        给插件按步取详情 JSON\n'
        '  pg project-data [--config <路径>]          输出一个项目的数据 JSON\n'
        '  pg refresh [--config <路径>]               更新一个项目的镜像、代码健康和缓存\n'
        '  pg models show|set|list-set …              读模型表、改格子或同步名单。详见 pg models --help\n'
        '  pg limit show|set …                      查看或调整并行步骤上限。详见 pg limit --help\n'
        '  pg brief [--step <步名> | --session <编号>] 按会话给开工提示，配置 read_first 可以带上要先读的页\n'
        '  pg next [--json]                           列待接手、待开工的步及模型建议\n'
        '  pg take [<步短名或旧别名>] [--over-limit <理由>] [--provider <哪家>] [--model <完整模型名>] [--effort <档>]\n'
        '                                             领一步，打印难度、类型、模型建议和工作副本，记下实际使用值\n'
        '  pg pause <步短名或旧别名> --why "<原因>"    暂停并让出位子。请先提交改动，远端模式下还要推送\n'
        '\n'
        '  pg req add <短名> "<名字>" (--original "<原话>" | --from-idea <编号> [--from-idea <编号> ...]) [--from owner|session] [--who <会话>]\n'
        '  pg req confirm <需求> [--skill <技能>] [--on <日子>]\n'
        '  pg req order <需求> [--before <需求> | --after <需求>]\n'
        '  pg req list [--json] | show <需求> | body <需求> [--file <路径>]\n'
        '  pg req rename <需求> "<新名字>" | who <需求> [--who <会话>]\n'
        '                                             登记需求、记敲定和调先后。会话提的需求登记时即敲定\n'
        '  pg req rm <需求> --why "<理由>" [--cascade]  删除未开工需求。用 --preview 查看影响清单\n'
        '  pg step rm <步> --why "<理由>" [--cascade] [--rev <版本>]  删除未开工步骤。用 --preview 查看影响清单\n'
        '  pg step add <短名> "<名字>" (--req <需求> | --fix | --candidate)\n'
        '              --difficulty <难度> --type <类型> --hit <号> [--scope <项> …] [--repo <仓库标签> …]\n'
        '              [--after <前置步[,前置步]> …] [--text "<意图>"]\n'
        '  pg step detail <步> --difficulty <难度> --type <类型> --hit <号>\n'
        '  pg step after <步> (<前置步> … | --clear)\n'
        '  pg step scope|repos|unbranch|move|rename <步> …\n'
        '                                             改步，旧号可用作别名；难度、类型和四问在开工前填写，四问全否写 --hit 0\n'
        '  pg step list [--req <需求>] [--state <状态>] [--fix | --candidate] [--grep <词>] [--done | --all] [--json]\n'
        '  pg step show <步短名或旧别名> [--json|--body] | body <步> [--file <路径>]\n'
        '  pg inbox <add|list|show|respond|done|edit|reopen|rm> …  管理收件箱。详见 pg inbox --help\n'
        '  pg idea <add|list|edit|order|rm> …         记、列、改、排序和删除想法。详见 pg idea --help\n'
        '  pg plan check [--json]                     核布局格式和要补的事；格式有问题退出码 1\n'
        '  pg plan tidy [--dry-run] [--why "<理由>"]    收口已完成的步和需求，挪进各自的 done/\n'
        '  pg plan init|path|status|push|pull|sync …   接入、读写和同步托管计划仓\n'
        '  pg plan ignore|restore|ignored|auto-adopt …  管理本机忽略名单和自动接入设置\n'
        '  pg attach <add|list|show|path|rm|draft|promote|compact> …  管理计划附件和本机草稿\n'
        '  pg check [--all] [--force]                 跑配置的检查，过了留凭证。详见 pg check --help\n'
        '  pg reviewed [--by "<谁审的>"] [--note "<一句>"]\n'
        '                                             为分支安全路径上的补丁记审查记录\n'
        '  pg start <会话> <分支> [--repo <仓库名>] [--over-limit <理由>]\n'
        '                   [--provider <哪家>] [--model <完整模型名>] [--effort <档>]\n'
        '                                             给已登记的分支开工作副本或接手已暂停的分支\n'
        '\n'
        '  pg land [<步短名或旧别名>] [--dry-run]      并主干、检查、合并和清理。详见 pg land --help\n'
        '  pg deploy [--mark <提交> [--repo <仓库>]] [--local | --shared] [--dry-run]\n'
        '                                             部署、打标记、收口。详见 pg deploy --help\n'
        '  pg deploy mode <show|set|template>          查看和配置部署方式，生成手工部署说明的空模板\n'
        '  pg release status [--json]  盘点待发布改动和建议版本\n'
        '  pg release [--repo <仓库>] [--dry-run | --mark <标签> [--target <目标>]]  发布或核对版本标签并归档\n'
        '  pg release mode <show|set|template> | target <set|rm>  配置发布方式和发布目标\n'
        '  pg review [--config <配置>] [--steps] [--json] [--out <文件>] [--no-fetch]\n'
        '                                             复盘报告，按步耗时、返工和花费\n'
        '  pg review --mark [--config <配置>]         记下本次复盘\n'
        '  pg words                                  步、需求和记号的说法\n'
        '  pg health [<组>…]                        检查代码健康。详见 pg health --help\n'
        '  pg quota [--json] | set | run              查看、设置或领用本机并行额度\n'
        '  pg real-info <清单>                        在当前仓库查已跟踪文件，退出码 0 没有、1 有、2 读不了清单\n'
        '  pg hooks [--all | --extras] [--check [--json] | --remove [--json]]\n'
        '                                             在 .git/hooks 装本工具的 Git 钩子。--all 连本机全部项目和 hook_repos，--extras 只管 hook_repos。取消接入或卸载时移除\n'
        '  pg toolchain <status|install|refresh|dir>                 查看或管理托管工具链\n'
        '  pg uninstall [--dry-run] [--purge-data] [--keep-hooks] [--json] [--yes]\n'
        '  pg hook <commit-msg|pre-commit|git-pre-push|codex> …\n'
        '                                             钩子入口。拦代码仓大文件，推主干照配置查凭证和审查记录\n'
        '  pg event <start|stop|waiting|error> --agent <名> --session <编号> [--text <一句>] [--cwd <目录>]\n'
        '  pg --version\n'
        '\n'
        '托管计划按当前代码仓自动查找，也可用 --project <项目键> 点名。\n'
        '--config 和 PG_CONFIG 可指定已接入的托管配置。pg groups 默认列本机项目。\n'
    ),
    'Usage: pg start <session> <branch> [--repo <repository>] [--over-limit <reason>] {options}': '用法：pg start <会话> <分支> [--repo <仓库>] [--over-limit <理由>] {options}',
}
