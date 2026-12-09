[English](README.md) | 简体中文

# Project Garden <img src="tools/paseo-plugin/assets/icon.png" width="48" height="48" alt="">

直接在 Paseo 的「项目」页里，和 Claude Code、Codex 等 AI 代理一起，把软件从想法做到落地。

Project Garden 将 Paseo 侧栏的「项目」页、`pg` 命令行和代理技能串成一体：计划文件只写意图，进度全部由 Git 与实时会话自动算出，多会话并行开发也不易撞车或写乱代码。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/screenshots/zh/projects-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/screenshots/zh/projects-light.png">
  <img alt="Project Garden「项目」页：山野手记的项目时间轴、徒步日志步骤列表与按路线与日期筛选日志的步骤进展" src="docs/assets/screenshots/zh/projects-light.png">
</picture>

*Paseo「项目」页中的仿真示例项目「山野手记」，直观呈现五段**项目时间轴**、需求下的**步骤**列表与实时步骤进展。GitHub 上会自动跟随浅色 / 深色主题切换。*

## 为什么用 Project Garden

在同一个代码仓库里同时开多个 AI 编程会话，很快就会遇到想法散乱、改撞文件、状态失真和代码退化。Project Garden 用机器可校验的规矩取代手填进度表：

| 多会话 AI 开发的常见痛点 | Project Garden 的解法 |
|---|---|
| 想法散落在聊天记录里，计划文档越写越重 | **两层计划，只写意图**：先把零散灵感记成**想法**，再整理成**需求**与可独立交付的**步骤**。人只写要做什么与怎么做，绝不手勾状态。 |
| 需求没问清，代理靠猜直接写偏 | **提问卡先敲定再开工**：**规划会话**先用结构化**提问卡**给出选项与推荐方案，需求确认后才拆出**步骤**。 |
| 多个会话同时改到同一批文件，互相冲突 | **作用域声明、依赖图与并行步骤上限**：每个**步骤**标明改动范围与**前置步骤**，在独立 Git 工作副本中开发；`pg take` 会在范围重叠、前置未合并或达到并行上限时直接拦截。 |
| 窗口、分支和会话一多，分不清谁在跑、谁卡着、合没合 | **状态全由 Git 与 Paseo 自动算出**：需求阶段、步骤进展、橙色**待你处理**角标与侧栏**进行中指示**全部由 Git 历史、普通合并提交、上线标签和实时会话推算，不用人手维护。 |
| 代理产出很快，代码结构与测试质量却悄悄滑坡 | **代码健康只升不降**：**架构健康**与**测试健康**为每项**指标**保留唯一**基线**；变好自动收紧，变差则拦截合入 `main`（除非写明放宽理由）；触碰安全路径还需独立上下文审查。 |

Project Garden 保持通用与公开：不覆盖业务运营或值班排障，也不包含任何公司或私有项目信息；本机环境、账号与约定由各项目写入自己的规范页。技能只有英文母版，会话会按你说话的语言回复，并按各项目配置的 `language`（`zh` 或 `en`）撰写需求页（中文为「原始需求 / 需求目标 / 不做范围 / 验收标准 / 技术路线」五段）、步骤正文与收件箱事项。

## 完整工作流导览

### 1. 收集想法并总览项目时间轴

一切从 Paseo 侧栏的「项目」页开始（见顶部主图）。左侧项目栏列出已接入项目、橙色**待你处理**计数（如 `山野手记` 的 `3` 项与 `进行中 1 步`）以及底部的 `+ 接入项目` 按钮。

选中一个项目后，五段**项目时间轴**与右侧需求、步骤两栏联动展开：

- **想法**：在输入框随手记下点子（`记一个想法...` → `记下`），随时勾选并**立项**（如 `营地卡片新增夜间观星能见度预报`）。
- **立项**：尚未确认的需求带 `澄清` 按钮留在这里（如 `海拔与天气预警`）；已确认但尚未拆完**步骤**的需求也会在此细化。
- **开发**：展示推进中的需求进度、可直达会话的运行行（`进行中：叠加海拔等高线图层`）与一键操作（`答复`、`待接手`）。
- **上线**：已合并待上线的步骤汇总为项目级卡片（`等你上线：2 步` → `上线`），下方列出全部步骤已合并的需求（`营地装备清单`）。**上线方式**设为**不上线**的项目，合并即完成。
- **落地**：已完成的需求自动归拢到这里（`2 条 · 最后 12-05`）。

点开需求（`徒步日志`）可查看全部**步骤**及 `开工` / `接手` 按钮与阻塞原因；点开具体**步骤**（`按路线与日期筛选日志`）则展示五阶段进展轨（**已登记 → 已细化 → 已开工 → 已合并 → 已上线**），以及推荐模型、**步骤难度**与**步骤类型**、`动哪些地方`、**前置步骤**和**后续步骤**。

### 2. 用提问卡澄清需求，收口「待你处理」

写代码前需要敲定口径，或开发会话中途遇到未定取舍时，Project Garden 会弹出结构化的**提问卡**，而不再把问题埋在终端日志里。

![「确认离线地图包缓存策略」提问卡：含单选与多选问题、推荐标记、填入全部推荐、全部按推荐提交与讨论按钮](docs/assets/screenshots/zh/question-card.png)

在 `确认离线地图包缓存策略` 提问卡中，每道题都配有背景说明、单选（`Q1`）或多选（`Q2`）选项、`推荐` 标记与单题补充说明入口。你可以一键 `填入全部推荐` 或 `全部按推荐提交`，也可以逐题点选，或点击 `讨论` 打开**规划会话**当面细聊。所有未答问题、会话审批与待你亲自处理的事项都会汇总到项目的橙色**待你处理**角标上，一眼就能看出哪些事项需要你介入。

### 3. 拆成步骤并用依赖图安全并行推进

需求确认后拆成可独立交付的**步骤**，每步标明**步骤难度**、**步骤类型**、改动范围和**前置步骤**。切到 `依赖图` 标签页，就能按波次看清哪些步骤可以同时跑、哪些必须等前置合并。

![山野手记「依赖图」标签页：显示并行上限 1/4、第 1 至第 3 波依赖连线、范围重叠防护及「离线轨迹导航计算」步骤详情](docs/assets/screenshots/zh/graph.png)

顶部汇总当前的**并行步骤上限**（`并行上限 1/4 · 可开工 1 · 依赖链波次 3`）。在 **第 1 波** 中，`叠加海拔等高线图层` 正在 `进行中`，`按路线与日期筛选日志` 处于 `待开工` 可立即并行领走，而 `按区域下载离线地图包` 因改动路径与进行中步骤重叠，被机器自动标为 `范围重叠` 并拦下，防止多会话改撞同一批文件。**第 2 波** 的 `离线轨迹导航计算`（`困难 · 架构（主）、后端`，**困难原因**：`并发与时序`）会等第 1 波两个前置步骤全部合并后自动解锁，完成后再解锁 **第 3 波** 的 `显示地图包新旧与空间占用`。

### 4. 一键派发会话、多供应商模型表与自动推进

除了给单个**步骤**点 `开工`，你还可以直接点项目头的 `规划`，用 Paseo 里已配置好的多供应商代理（Claude Code、Codex 等）一键派发**规划会话**。

![「规划：山野手记」派发确认框：展示当面规划、自动整理与自动推进三种场景、模型表预填、权限模式、补充要求及 Paseo 侧栏进行中指示](docs/assets/screenshots/zh/dispatch-models.png)

规划派发提供三种场景：

- **当面规划**（`互动`）：先摸底汇报现状，等你指示再调整计划或提新需求。
- **自动整理**（`无人值守`）：不等你，立即消化已答复事项、补拆步骤并分流候选。
- **自动推进**（`无人值守`）：理顺队列并按并行上限自动分波派步开工，可按需勾选 `合并后自动上线`。

弹窗会自动按**模型表**填入对应模型、思考档位与权限模式（图中规划格预填了 `Claude · Opus 5.5 · High` 与 `Auto mode`，背景右侧困难架构步骤则自动推荐 `GPT-6.2-Astra xhigh`），随时可点 `换` 临时覆盖，并在 `补充要求（选填）` 中追加本轮指令。最左侧 Paseo 侧栏的「项目」行还会显示实时**进行中指示**（此处亮起 `1` 步进行中）和一键**记想法**按钮。

### 5. 合并上线、查看项目数据与代码健康

每个步骤会话都在独立 Git 工作副本中开发，通过 `pg check` 留下与提交树绑定的**提交凭证**（触碰安全路径时先过独立上下文审查），再由 `pg land` 以普通合并提交合入 `main`，界面随之自动识别已合并。项目可按需选择**上线方式**（**自动**、**手工**或**不上线**）。

![山野手记「项目数据」标签页：展示代码量、测试时长（CPU 秒）与每天合并图表，右侧对应徒步日志步骤列表与「按路线与日期筛选日志」步骤说明](docs/assets/screenshots/zh/data.png)

切到 `项目数据` 标签页，即可查看由 Git 历史与测试执行自动算出的 `代码量（行）`（`代码`、`测试`、`文档`）、`测试时长（CPU 秒）` 和 `每天合并` 趋势；同页向下滚动还汇总**复盘**入口、上线记录、**架构健康**与**测试健康**基线以及卫生巡检提醒。右侧切到 `步骤说明` 标签页，可以随时对照查看该步骤的 `步骤简介`、`验收标准`、`参考资料` 与 `边界`。

### 6. 窄屏与移动端紧凑视图随时跟进

Paseo 的桌面端与移动端共用同一台主机服务；窗口变窄或在手机上打开时，「项目」页会自动切换为单栏紧凑视图。

<img src="docs/assets/screenshots/zh/compact.png" width="360" alt="山野手记手机端紧凑视图：单栏展示想法到落地的完整项目时间轴与右下角悬浮记想法按钮">

单栏视图完整保留从 `想法` → `立项` → `开发` → `上线` → `落地` 的**项目时间轴**、`需求` / `依赖图` / `项目数据` 标签页切换以及 `澄清`、`答复`、`上线` 一键按钮；右下角悬浮的绿色**记想法**按钮让你随时随地随手记下新点子。

## 快速上手

**平台与前置条件**：支持 Windows、Linux 和 macOS。Paseo 主机需要 **Paseo 0.18.2 及以上**、**Python 3.9 及以上**、**Git**，并在 Paseo 中配置好至少一个代理提供方。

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
2. **安装托管工具链**：打开 **项目** 页，在首次安装引导弹窗中预览并一键安装托管的 `pg` 命令（`~/.local/bin/pg`，Windows 同时生成 `pg.cmd`）与内置的三项核心技能（`projectgarden-rules`、`dev-workflow`、`commit-style`）。未安装工具链前，也可以先浏览页面并接入项目。
3. **接入首个项目并开始规划与派发**：点击 **+ 接入项目** 接入现有 Git 仓库（普通目录也可引导初始化 Git），记下第一个想法或点击 **规划**，即可开始澄清需求、拆步并派发会话。

**一键干净卸载**：移除 Paseo 插件前，可在 **通用** 设置中点击 **卸载前清理**，或运行 `pg uninstall --dry-run` 预览、`pg uninstall --yes` 清理托管工具链文件（默认保留本地计划数据）。数据路径与权限说明见 [插件说明](tools/paseo-plugin/OVERVIEW.zh-CN.md)，命令行与清理细则见 [pgtool 说明](tools/pgtool/README.md) 与 [托管工具链清理](tools/pgtool/README.md#managed-toolchain-cleanup)。

---

## 进阶用法与仓库维护

### 独立 CLI 与代理插件市场安装

不安装 Paseo 插件也可以单独使用 `pg` 命令与技能，或直接通过 Claude Code / Codex 插件市场安装技能：

```sh
# 单独安装 pg 命令行（需要 Python 3.9+ 及 uv 或 pipx）
uv tool install "git+https://github.com/je00/paseo-projectgarden@pgtool-v<version>#subdirectory=tools/pgtool"
```

```sh
# Claude Code
/plugin marketplace add https://github.com/je00/paseo-projectgarden
/plugin install projectgarden@projectgarden
/plugin install write-docs@projectgarden

# Codex
codex plugin marketplace add https://github.com/je00/paseo-projectgarden
codex plugin add projectgarden@projectgarden
codex plugin add write-docs@projectgarden
```

完整命令行参数与子命令参考见 [pgtool 说明](tools/pgtool/README.md)。

### 本地开发

在 Linux 和 macOS 上，克隆本仓库后运行 `./install.sh`，技能改动立即生效：

```bash
git clone https://github.com/je00/paseo-projectgarden ~/Projects/projectgarden
~/Projects/projectgarden/install.sh
```

`install.sh` 会将技能软链到 `~/.claude/skills/` 和 `~/.agents/skills/`、将子代理软链到 `~/.claude/agents/`，用 `uv`（或 `pipx`）从当前工作副本安装 `~/.local/bin/pg`，并在检测到 `paseo` 命令时安装或热重载 `projectgarden` 插件（无需重启守护进程）。移动仓库路径或升级后重新执行即可。如果 `pg` 或对应技能链接已由 Paseo 托管，脚本会在改写前停下并提示先执行 `pg uninstall --yes`。使用此脚本链接技能后，请勿再从代理插件市场重复安装。

对于 Paseo 托管的工具链，可用 `pg toolchain status` 查看本机安装位置，用 `pg uninstall --dry-run` 预览清理（详见 [托管工具链清理](tools/pgtool/README.md#managed-toolchain-cleanup)）。

### 仓库目录结构

```text
.claude-plugin/marketplace.json   代理插件市场清单（Claude Code 与 Codex 共用）
plugins/
  projectgarden/                  插件：项目规矩、多会话开发流程与提交说明
    .claude-plugin/plugin.json
    skills/projectgarden-rules/   计划只写意图、Git 与会话算状态、机器把关领步推送与代码健康
    skills/dev-workflow/          一步一个会话：规划、领步到合并、上线与按路径触发审查
    skills/commit-style/          提交、合并与发版说明格式及机器读取的尾部字段
  write-docs/                     插件：编写给 AI 会话阅读的规矩、技能与提示词
    skills/write-docs/
    agents/docs-reviewer.md       只读文档审查子代理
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

- **代理插件**（`plugins/<plugin>/`）：更新 `<plugin>/.claude-plugin/plugin.json` 中的 `version` 并在其 `CHANGELOG.md` 记录变更，合入 `main` 后打标签 `<plugin>--v<version>`（Claude Code 依赖解析格式）。新增、改名或删除技能与插件时，同步更新 `.claude-plugin/marketplace.json` 并运行 `claude plugin validate .`。
- **CLI 包**（`tools/pgtool/`）：更新 `tools/pgtool/src/pgtool/__init__.py` 中的 `__version__` 与 `tools/pgtool/CHANGELOG.md`，合入 `main` 后打标签 `pgtool-v<version>`。外部可通过 `uv tool install "git+<URL>@pgtool-v<version>#subdirectory=tools/pgtool"` 安装。
- **Paseo 插件 npm 包**（`tools/paseo-plugin/`）：更新 `tools/paseo-plugin/package.json` 的 `version` 与 `tools/paseo-plugin/CHANGELOG.md`；合入 `main` 后在该合并提交的 `tools/paseo-plugin/` 目录执行 `npm publish`（`prepack` 会自动打包 `pg` 与三项核心技能），再打标签 `paseo-projectgarden-v<version>`。
- **约定与样例**（`spec/`）：解析或推导语义变化时先改样例、同步递增 [spec/README.md](spec/README.md) 的约定版本并记录变更。
- **单独分享某项技能**：运行 `git subtree split --prefix=plugins/<plugin>/skills/<skill> -b <skill>-only` 推到只读镜像；修改一律回到本仓库，本仓库是唯一母本。

### 推送前检查

向 `main` 推送前运行 `scripts/check <real-info-list>`（公开 CI 无私有敏感词清单时运行 `scripts/check --ci`）。敏感词清单每行一个禁用字符串（人名、机器名、内部地址、私有项目专有词），永不提交到仓库。

`scripts/check` 覆盖四个检查段（`real-info`、`tests`、`lint`、`plugin`）：真实信息扫描、Python 语法与 `pgtool` 测试及**架构健康**、中性称谓与淘汰品牌/译名防回流校验、JSON 校验、技能目录名一致性、`commit-style` 样例校验、发版提醒，以及 Paseo 插件类型检查、测试、市场说明页合规检查与跨端 UI 校验。

## 许可

Apache-2.0，全文见 [LICENSE](LICENSE)。
