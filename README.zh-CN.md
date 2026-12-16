<p align="center"><img src="tools/paseo-plugin/assets/icon.png" width="176" height="176" alt="Project Garden"></p>

<h1 align="center">Project Garden</h1>

<p align="center"><a href="README.md">English</a> | 简体中文</p>

直接在开源 ADE（智能体开发环境）Paseo 的「项目」页里，配合任意 Paseo 支持的 AI 代理，把软件从想法做到落地。

把长期维护的项目当作一座花园：一颗想法的种子历经开垦、灌溉、破土与初绽，最终促成一整座花团锦簇的花园。把品味与决策留在你手里，把执行交给清爽、透明、可控的并行流水线。

Project Garden 将 Paseo 侧栏「项目」页、`pg` 命令行与通用 Agent Skills 串成一体：先用不接入模型的「想法」区零负担记下灵感，有空再用提问卡敲定需求与路线，最后按步骤拆进独立会话并行推进，进度全部由 Git 与实时会话自动算出。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/screenshots/zh/projects-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/screenshots/zh/projects-light.png">
  <img alt="Project Garden「项目」页：遥测工作台的项目时间轴、WebGL 实时波形与插件画布步骤列表、自定义协议插件热加载与调参步骤进展，以及侧栏并列的无刷电驱与插件市场服务" src="docs/assets/screenshots/zh/projects-light.png">
</picture>

*Paseo「项目」页中的仿真示例项目「遥测工作台」（跨端遥测分析平台，5 万行级多语言代码仓，左侧栏并列嵌入式项目「无刷电驱」与「插件市场服务」），直观呈现按需自适应 4 / 5 / 6 段的**项目时间轴**、需求下的**步骤**列表与实时步骤进展。GitHub 上会自动跟随浅色 / 深色主题切换。*

## 为什么用 Project Garden

大模型越强越容易“大包大揽”，一句模糊提示词换来的往往是黑盒过程与模型的局部最优解。模型能走通每条实现路径，但只有人能决定产品品味与生产路线。

Project Garden 运行在开源开发环境 Paseo 中，让多款编码代理在隔离的 Git 工作副本中协作。你可以在电脑或手机上随手记下想法，无需调用模型。开始规划时，内置的 `pg-grill` 技能会逐轮追问，把决定写入项目计划。

| 盲盒式 Vibe Coding | Project Garden |
|---|---|
| 灵感塞进干活中的会话会分散注意力，另开 AI 对话又太重 | **不接入模型的「想法」区**：桌面与手机随手零负担记下，有空再开独立会话归类立项。 |
| 靠模糊提示词赌运气，代理靠猜直接写偏 | **提问卡反过来拷问你**：**规划会话**先用结构化**提问卡**对齐边界、验收标准与技术路线，确认后再拆**步骤**。 |
| 规划、改需求、写代码全挤在一条会话里，越聊越乱 | **一步一会话，规划与执行隔离**：自动推进只盯进度，**步骤**在干净上下文中交付，随时记新点子互不干扰。 |
| 终端日志像黑盒，光靠 worktree 并行仍容易在合并时冲突返工 | **图形化透明 + 安全并行**：Git 与实时会话自动算出**项目时间轴**、**依赖图**与**待你处理**；`pg take` 拦截范围重叠，**模型表**按难度与类型匹配任意 Paseo 代理。 |
| 一锤子买卖，代码结构与测试质量随速度悄悄滑坡 | **迭代纠偏 + 可运行脚本守住代码健康**：交付后新点子与疏漏随时回立项闭环；**架构健康**与**测试健康**脚本基线只升不降，触碰安全路径强制独立上下文审查。 |

Project Garden 保持通用与公开，不含私有项目信息；技能采用英文母版，会话按你说话的语言回复，并按项目配置的 `language`（`zh` 或 `en`）撰写需求页（中文为「原始需求 / 需求目标 / 不做范围 / 验收标准 / 技术路线」五段）、步骤正文与收件箱事项。

## 完整工作流导览

### 1. 收集想法并总览项目时间轴

一切从 Paseo 侧栏的「项目」页开始（见顶部主图）。左侧项目栏列出已接入的多领域项目、橙色**待你处理**计数（如 `遥测工作台` 的 `3` 项与 `进行中 1 步`，下方并列嵌入式固件项目 `无刷电驱` 的 `1` 项与纯软件服务 `插件市场服务`）以及底部的 `+ 接入项目` 按钮。

<p align="center"><img src="docs/assets/illustrations/zh/stages.png" width="760" alt="项目时间轴示意图（按需 4 / 5 / 6 段）：想法（埋下种子）、立项（开垦松土）、开发（灌溉滋养）、部署（破土萌芽）、发布（五瓣初绽）、落地（开花成树）"></p>

选中一个项目后，按需自适应 4 / 5 / 6 段的**项目时间轴**（独立开启或关闭**部署**与**发布**）与右侧需求、步骤两栏联动展开：

- **想法**：不接入模型的轻量收件箱。后台推进开发时随手记下点子（`记一个想法...` → `记下`），不打断干活中的会话；有空再勾选**立项**（如 `一键导出故障前 5 秒回放包供团队复现`）。
- **立项**：尚未确认的需求带 `澄清` 按钮留在这里（如 `多租户工作空间权限与审计日志`）；已确认但尚未拆完**步骤**的需求也会在此细化。
- **开发**：展示推进中的需求进度、可直达会话的运行行（`进行中：实现流式写入环形分片引擎`）与一键操作（`答复`、`待接手`）。
- **部署**（可选）：已合并待部署的步骤汇总为项目级卡片（`等你部署：2 步` → `部署`），下方列出全部步骤已合并的需求（`零停机灰度切流与 OAuth 令牌轮换`）。支持**本机**（仅记本机、绝不推远端）与**共享**（写入非标签引用 `refs/pg/deploy/`）两种**部署范围**。
- **发布**（可选）：已合并或已部署、等待正式发版给用户的步骤汇总进**待发布清单**（`待发布：1 步`，下方列出 `跨端 CLI 与 USB-CAN 采集桥`），不计入橙色**待你处理**角标；支持按路径与标签前缀映射单包或多包**发布目标**。点**发布**派出发布会话：先用 `pg release status` 盘点，再用提问卡跟你确认版本号，发布后打标签收口；**自动推进**永不自动对外发版。
- **落地**：已完成的需求自动归拢到这里，并显示主发布目标的版本胶囊（`2 条 · 最后 12-14`）。**部署方式**与**发布方式**均设为**不部署 / 不发布**的项目，合并即完成。

点开需求（`WebGL 实时波形与插件画布`）可查看全部**步骤**及 `开工` / `接手` 按钮与阻塞原因；点开具体**步骤**（`支持自定义协议插件热加载与调参`）则展示自适应 4 / 5 / 6 格进展轨（完整六格为 **已登记 → 已细化 → 已开工 → 已合并 → 已部署 → 已发布**，不部署也不发布时合并即**已完成**），以及推荐模型、**步骤难度**与**步骤类型**、`动哪些地方`（跨 `web/` 与 `api/` 多语言路径）、**前置步骤**和**后续步骤**。

### 2. 用提问卡澄清需求，收口「待你处理」

写代码前需要敲定口径，或开发会话中途遇到未定取舍时，Project Garden 会把追问呈现为结构化的**提问卡**，而不再埋在终端日志里。

![「确认分布式遥测回放存储与协议接入策略」提问卡：含单选与多选问题、推荐标记、填入全部推荐、全部按推荐提交与讨论按钮](docs/assets/screenshots/zh/question-card.png)

在 `确认分布式遥测回放存储与协议接入策略` 提问卡中，每道题都配有背景说明、单选（`Q1` 冷热分层存储策略）或多选（`Q2` 默认内置的 `JustFloat / FireWater` 与 `CANopen / OpenTelemetry` 协议解码插件）选项、`推荐` 标记与单题补充说明入口。你可以一键 `填入全部推荐` 或 `全部按推荐提交`，也可以逐题点选，或点击 `讨论` 打开**规划会话**当面细聊。所有未答问题、会话审批与待你亲自处理的事项都会汇总到项目的橙色**待你处理**角标上，一眼看出哪些节点需要你拍板。

### 3. 拆成步骤并用依赖图安全并行推进

需求确认后拆成可独立交付的**步骤**（一步一会话、独立 Git 工作副本），每步标明**步骤难度**、**步骤类型**、改动范围和**前置步骤**。切到 `依赖图` 标签页，即可按波次看清并行进度与依赖关系。

![遥测工作台「依赖图」标签页：显示并行上限 1/4、第 1 至第 3 波依赖连线、范围重叠防护及「分布式多节点时间轴乱序归并」步骤详情](docs/assets/screenshots/zh/graph.png)

顶部汇总当前的**并行步骤上限**（`并行上限 1/4 · 可开工 2 · 依赖链波次 3`）。在 **第 1 波** 中，`实现流式写入环形分片引擎` 正在 `进行中`，`支持自定义协议插件热加载与调参` 处于 `待开工` 可立即并行领走，而 `按时间窗口与通道裁剪冷数据分片` 因改动路径（`engine/storage/segment.rs`）与进行中步骤重叠，被机器自动标为 `范围重叠` 并拦下，防止多会话改撞同一批文件。**第 2 波** 的 `分布式多节点时间轴乱序归并`（`困难 · 架构（主）、后端`，**困难原因**：`并发与时序`）会等第 1 波两个前置步骤全部合并后自动解锁，完成后再解锁 **第 3 波** 的 `展示回放缓存水位与丢帧告警条`。

### 4. 一键派发会话、多供应商模型表与自动推进

除了给单个**步骤**点 `开工`，你还可以直接点项目头的 `规划`，用 Paseo 中已配置的任意代理提供方一键派发**规划会话**。

![「规划：遥测工作台」派发确认框：展示当面规划、自动整理与自动推进三种场景、模型表预填、权限模式、补充要求及 Paseo 侧栏进行中指示](docs/assets/screenshots/zh/dispatch-models.png)

规划派发提供三种场景：

- **当面规划**（`互动`）：先摸底汇报现状，等你指示再调整计划或提新需求。
- **自动整理**（`无人值守`）：不等你，立即消化已答复事项、补拆步骤并分流候选。
- **自动推进**（`无人值守`）：理顺队列并按并行上限自动分波派步开工，可按需勾选 `合并后自动部署`（只接管部署，永不自动对外发布）。

弹窗会自动按**模型表**填入对应模型、思考档位与权限模式（图中规划格预填了 `Claude · Opus 5.5 · High` 与 `Auto mode`，背景右侧困难架构步骤则自动推荐 `GPT-6.2-Astra xhigh`），随时可点 `换` 临时覆盖，并在 `补充要求（选填）` 中追加本轮指令。最左侧 Paseo 侧栏的「项目」行还会显示实时**进行中指示**（此处亮起 `1` 步进行中）和一键**记想法**按钮。

### 5. 合并、部署与发布，查看项目数据与代码健康

每个步骤会话在独立 Git 工作副本中开发，通过 `pg check` 留下与提交树绑定的**提交凭证**（触碰安全路径时先过独立上下文审查），再由 `pg land` 以普通合并提交合入 `main`，界面随之自动识别已合并。项目可独立配置**部署方式**（**自动**、**手工**或**不部署**，并选**本机**或**共享**范围）与**发布方式**（**不发布**、**自动**或**手工**，并按路径映射**发布目标**）；即便外部手动打上正式版本标签，看板也会自动判定受影响步骤为**已发布**。交付后的新需求或模型疏漏随时记入想法区，进入下一轮迭代。

![遥测工作台「项目数据」标签页：展示 5.1 万行代码量、58.4 秒测试时长（CPU 秒）与每天合并图表，右侧对应步骤列表与「支持自定义协议插件热加载与调参」步骤说明](docs/assets/screenshots/zh/data.png)

切到 `项目数据` 标签页，即可查看由 Git 历史与测试执行自动算出的 `代码量（行）`（`代码 5.1 万`、`测试 2.0 万`、`文档 2433`）、`测试时长（CPU 秒）`（`58.4 秒`）和 `每天合并` 趋势；同页向下滚动还汇总**复盘**入口、部署记录、发布记录、**架构健康**与**测试健康**基线以及卫生巡检提醒。右侧切到 `步骤说明` 标签页，可以随时对照查看该步骤的 `步骤简介`、`验收标准`、`参考资料` 与 `边界`。

### 6. 窄屏与移动端紧凑视图随时跟进

Paseo 的桌面端与移动端共用同一台主机守护进程；窗口变窄或在手机上打开时，「项目」页会自动切换为单栏紧凑视图。

<img src="docs/assets/screenshots/zh/compact.png" width="360" alt="遥测工作台手机端紧凑视图：单栏展示想法到落地的完整项目时间轴与右下角悬浮记想法按钮">

单栏视图完整保留按需展开的 `想法` → `立项` → `开发` → `部署` → `发布` → `落地` **项目时间轴**、`需求` / `依赖图` / `项目数据` 标签页切换以及 `澄清`、`答复`、`部署` 一键按钮；右下角悬浮的绿色**记想法**按钮不接入模型，让你随时随地零负担记下新点子。

## 快速上手

**平台与前置条件**：支持 Windows、Linux 和 macOS。Paseo 主机需要 **Paseo 0.18.2 及以上**、**Python 3.9 及以上**、**Git**，并在 Paseo 中配置好至少一个代理提供方（支持 Paseo 所接入的全部 AI 代理）。

### 安装 Paseo 插件

在 Paseo 插件市场搜索 **Project Garden** 安装，或在 Paseo 主机上直接用命令安装：

```sh
# 从 npm 安装
paseo plugin install npm:paseo-projectgarden

# 或直接从公开 Git 仓库安装
paseo plugin install https://github.com/je00/paseo-projectgarden --path tools/paseo-plugin
```

### 三步开始使用

1. **在侧栏启用「项目」**：打开 Paseo 的 **设置 > 侧栏**，开启 **项目** 入口。
2. **安装托管工具链**：打开 **项目** 页，在首次安装引导弹窗中预览并一键安装托管的 `pg` 命令（`~/.local/bin/pg`，Windows 同时生成 `pg.cmd`）与全部六项内置技能（`projectgarden-rules`、`dev-workflow`、`commit-style`、`write-docs`、`pg-grill` 和 `pg-domain-modeling`）。未安装工具链前，也可以先浏览页面并接入项目。
3. **接入首个项目并开始规划与派发**：点击 **+ 接入项目** 接入现有 Git 仓库（普通目录也可引导初始化 Git），在「想法」区随手记下第一个点子或点击 **规划**，即可开始澄清需求、拆步并派发会话。

**一键干净卸载**：移除 Paseo 插件前，可在 **通用** 设置中点击 **卸载前清理**，或运行 `pg uninstall --dry-run` 预览、`pg uninstall --yes` 清理托管工具链文件（默认保留本地计划数据）。数据路径与权限说明见 [插件说明](tools/paseo-plugin/OVERVIEW.zh-CN.md)，命令行与清理细则见 [pgtool 说明](tools/pgtool/README.md) 与 [托管工具链清理](tools/pgtool/README.md#managed-toolchain-cleanup)。

---

## 进阶用法与仓库维护

### 独立 CLI 与代理插件市场安装

在 Paseo 之外也可以使用 `pg` 和这些技能。请单独安装命令行工具。Claude Code 和 Codex 插件市场中的 `projectgarden` 插件已包含全部六项技能。

```sh
# 单独安装 pg 命令行（需要 Python 3.9+ 及 uv 或 pipx）
uv tool install "git+https://github.com/je00/paseo-projectgarden@pgtool-v<version>#subdirectory=tools/pgtool"
```

```sh
# Claude Code
/plugin marketplace add https://github.com/je00/paseo-projectgarden
/plugin install projectgarden@projectgarden

# Codex
codex plugin marketplace add https://github.com/je00/paseo-projectgarden
codex plugin add projectgarden@projectgarden
```

完整命令行参数与子命令参考见 [pgtool 说明](tools/pgtool/README.md)。

### 本地开发

在 Linux 和 macOS 上，克隆本仓库后运行 `./install.sh`，技能改动立即生效：

```bash
git clone https://github.com/je00/paseo-projectgarden ~/Projects/projectgarden
~/Projects/projectgarden/install.sh
```

`install.sh` 会将技能软链到 `~/.claude/skills/` 和 `~/.agents/skills/`，用 `uv`（或 `pipx`）从当前工作副本安装 `~/.local/bin/pg`，并在检测到 `paseo` 命令时安装或热重载 `projectgarden` 插件（无需重启守护进程）。移动仓库路径或升级后重新执行即可。如果 `pg` 或对应技能链接已由 Paseo 托管，脚本会在改写前停下并提示先执行 `pg uninstall --yes`。使用此脚本链接技能后，请勿再从代理插件市场重复安装。

对于 Paseo 托管的工具链，可用 `pg toolchain status` 查看本机安装位置，用 `pg uninstall --dry-run` 预览清理（详见 [托管工具链清理](tools/pgtool/README.md#managed-toolchain-cleanup)）。

### 仓库目录结构

```text
.claude-plugin/marketplace.json   代理插件市场清单（Claude Code 与 Codex 共用）
plugins/
  projectgarden/                  包含六项内置技能的代理插件
    .claude-plugin/plugin.json
    skills/projectgarden-rules/   计划只写意图、Git 与会话算状态、机器把关领步推送与代码健康
    skills/dev-workflow/          一步一个会话：规划、领步到合并、部署与发布配置及按路径触发审查
    skills/commit-style/          提交、合并与发版说明格式及机器读取的尾部字段
    skills/write-docs/            编写给 AI 会话阅读的规矩、技能与提示词
      references/docs-reviewer.md 跨代理通用的文档审查清单
    skills/pg-grill/              追问澄清需求，把决定写入托管计划
    skills/pg-domain-modeling/    统一术语并记录架构决策
tools/pgtool/                     独立 Python CLI（pg）：接入项目、领步、凭证、状态、代码健康与复盘
tools/paseo-plugin/               Paseo 插件（paseo-projectgarden）：「项目」侧栏页、模型表与「怎么运转」
spec/                             机器可校验约定、JSON Schema 与认法样例，供 pgtool 及下游测试对照
scripts/check                     本仓库推送前检查套件（real-info / tests / lint / plugin）
GLOSSARY.md                       中英文统一术语表
docs/                             架构决策记录（docs/adr/）与 README 实测截图（docs/assets/screenshots/）
install.sh                        本地开发安装脚本（Linux / macOS）
```

技能采用 Agent Skills 格式（`SKILL.md` 加 `references/`），单个技能目录即可独立使用；技能之间一律按名称互相引用，不写路径。共享界面与流程术语见 [GLOSSARY.md](GLOSSARY.md)。

### 发版流程

照 [RELEASE.md](RELEASE.md) 发版：发布会话先用 `pg release status` 盘点，发布有改动的目标，再用 `pg release --mark <tag>` 收口（`dev-workflow` 技能的 `references/release.md`）。各包要点：

- **代理插件**（`plugins/<plugin>/`）：更新 `<plugin>/.claude-plugin/plugin.json` 中的 `version` 并在其 `CHANGELOG.md` 记录变更，合入 `main` 后打标签 `<plugin>--v<version>`（Claude Code 依赖解析格式）。新增、改名或删除技能与插件时，同步更新 `.claude-plugin/marketplace.json` 并运行 `claude plugin validate .`。
- **CLI 包**（`tools/pgtool/`）：更新 `tools/pgtool/src/pgtool/__init__.py` 中的 `__version__` 与 `tools/pgtool/CHANGELOG.md`，合入 `main` 后打标签 `pgtool-v<version>`。外部可通过 `uv tool install "git+<URL>@pgtool-v<version>#subdirectory=tools/pgtool"` 安装。
- **Paseo 插件 npm 包**（`tools/paseo-plugin/`）：更新 `tools/paseo-plugin/package.json` 的 `version` 与 `tools/paseo-plugin/CHANGELOG.md`；合入 `main` 后在该合并提交的 `tools/paseo-plugin/` 目录执行 `npm publish`（`prepack` 会自动打包 `pg` 与全部六项内置技能），再打标签 `paseo-projectgarden-v<version>`。
- **约定与样例**（`spec/`）：解析或推导语义变化时先改样例、同步递增 [spec/README.md](spec/README.md) 的约定版本并记录变更。
- **单独分享某项技能**：运行 `git subtree split --prefix=plugins/<plugin>/skills/<skill> -b <skill>-only` 推到只读镜像；修改一律回到本仓库，本仓库是唯一母本。

### 推送前检查

向 `main` 推送前运行 `scripts/check <real-info-list>`（公开 CI 无私有敏感词清单时运行 `scripts/check --ci`）。敏感词清单每行一个禁用字符串（人名、机器名、内部地址、私有项目专有词），永不提交到仓库。

`scripts/check` 覆盖四个检查段（`real-info`、`tests`、`lint`、`plugin`）：真实信息扫描、Python 语法与 `pgtool` 测试及**架构健康**、中性称谓与淘汰品牌/译名防回流校验、JSON 校验、技能目录名一致性、`commit-style` 样例校验、发版提醒，以及 Paseo 插件类型检查、测试、市场说明页合规检查与跨端 UI 校验。

## 许可

Apache-2.0，全文见 [LICENSE](LICENSE)。
