# Project Garden

Shared vocabulary for taking AI-built software from idea to delivery with Project Garden. The Owner raises requirements, sessions execute **Steps**, and the Projects page shows progress for both.

## Language

### Brand

**Project Garden** (`zh-CN`: Project Garden):
The canonical user-facing display name for the product and Paseo plugin in both English and Chinese.
_Avoid_: ProjectGarden, 看板花圃, 项目花圃

### Requirement Pages and Step Files

**Original** (`zh-CN`: 原始需求):
The requester's verbatim words and confirmed additions; for a session-discovered requirement, the session that found it and why.
_Avoid_: Raw request, Verbatim, 原话（用作需求段标题时）

**Goal** (`zh-CN`: 需求目标):
The outcome and scope expected by the Owner.
_Avoid_: Objective, What we want, 要什么

**Non-Goals** (`zh-CN`: 不做范围):
Work explicitly excluded from the requirement.
_Avoid_: Out of scope, Don't do, 不要什么

**Acceptance Criteria** (`zh-CN`: 验收标准):
Observable conditions that determine whether a requirement or **Step** is complete.
_Avoid_: Definition of done, Done criteria, 做完怎么算、完成标准、完成标准（就这些）

**Approach** (`zh-CN`: 技术路线):
Shared technical decisions for implementing a requirement.
_Avoid_: Tech plan, Implementation notes

**Questions for Owner** (`zh-CN`: 待确认事项):
Open questions that need the Owner's answers before a requirement is confirmed.
_Avoid_: Open items, Owner to-dos, 要你做或定的

**References** (`zh-CN`: 参考资料):
Files or sections to read before working on a **Step**.
_Avoid_: Reading list, Required reading, 要读的

**Boundaries** (`zh-CN`: 边界):
Scope limits on a **Step** and decisions reserved for the Owner.
_Avoid_: Constraints, Limits

**Attachment** (`zh-CN`: 附件):
An image, self-contained HTML mockup, or reference file that belongs to a requirement or **Step** and can be shared with the project plan.
_Avoid_: Proposal file, 小样（指全部资源时）

**Draft Attachment** (`zh-CN`: 草稿附件):
A device-local resource for preparing a requirement, **Step**, or planning question before it becomes a shared **Attachment**.

### Projects Page

**Project** (`zh-CN`: 项目):
A directory with its own requirements and **Steps**, identified by the same name and location as the project in the session host app.
_Avoid_: Board (when referring to the page), Workspace, 看板（指页面时）、工作区

**Add Project** (`zh-CN`: 接入项目; action: Add / 接入):
Connect a **Project** from the session host app to Project Garden and create its local plan outside the code folder. Adding a folder without Git asks to initialize it first. Added **Projects** share a saved list order across devices on the same host, with registration setting the initial order and dragging changing it.
_Avoid_: Onboard, Import, Completed projects, 导入、已完成项目

**Other Paseo Projects** (`zh-CN`: 其他 Paseo 项目):
The collapsed group below the added **Projects** listing the host app's **Projects** that are not added yet, each with **Add** and **Ignore**.
_Avoid_: Candidates (in the UI), Discovered projects, 候选项目、发现的项目

**Ignored** (`zh-CN`: 已忽略; actions: Ignore / 忽略, Restore / 恢复):
A host-app **Project** hidden from **Other Paseo Projects** and from new-project notices until restored. **Detach** also records the **Project** here.

**Needs Initial Commit** (`zh-CN`: 待建初始提交):
A **Project** whose repository has no commits yet. Ideas and requirements work as usual; before the first **Step** starts, the **Project** page asks you to check `.gitignore` and make the initial commit.
_Avoid_: Zero commits, Empty repository, 零提交

**Planning Session** (`zh-CN`: 规划会话):
A session for maintaining a **Project**'s plan. The board names project-level and specialist planning sessions `<project> planning | <task>` (`<项目> 规划｜<具体事项>`).
_Avoid_: 排活会话、排活

**Interactive Planning** (`zh-CN`: 当面规划):
The standing project-level **Planning Session** that reviews the plan with the Owner and takes their instructions. A bare planning title also denotes this scenario.

**Auto-organize** (`zh-CN`: 自动整理):
A task-based **Planning Session** that records resolved inbox items, details confirmed requirements, and triages **Needs Triage** candidates unattended.

**Auto-advance** (`zh-CN`: 自动推进):
A task-based **Planning Session** that dispatches eligible **Steps** in successive waves. When automatic deployment is enabled, that session also deploys according to **Deploy at the end** or **Deploy as items finish**.

**Deploy at the end** (`zh-CN`: 统一部署):
The **Auto-advance** timing for deployment after the run's work and approvals settle.

**Deploy as items finish** (`zh-CN`: 尽快部署):
The **Auto-advance** timing for deployment once a **Requirement** is fully merged or a small fix is merged. The session first dispatches the **Steps** it can start or resume.

**Reopen** (auto-advance, `zh-CN`: 拾回):
The Owner's authorization to continue a finished **Auto-advance** run in its original **Planning Session**.

**Step** (`zh-CN`: 步骤; counter/demonstrative: 步, e.g. 共 12 步, 这一步):
An independently deliverable unit of work under a requirement or registered as standalone work. The track has four stages plus one each for **Deploy** and **Release** when the **Step** needs them.
_Avoid_: Task (when referring to a Step), Patch (as a step-detail eyebrow), 步（独立作名词时）、任务（指代步骤时）、修补（作步骤详情眉标时）

**Registered** (`zh-CN`: 已登记):
The stage after a **Step** is entered in the plan and before its details are complete.

**Detailed** (`zh-CN`: 已细化):
The stage after a **Step** has complete details and before work starts. Blockers can still prevent a claim.

**Started** (step stage, `zh-CN`: 已开工):
The stage after work on a **Step** has started and before its branches have all merged. It includes paused steps.

**Merged** (`zh-CN`: 已合并):
The stage after all branches of a **Step** have merged while it awaits **Deploy** or **Release**.

**Deployed** (`zh-CN`: 已部署):
A **Step** installed in the project's own environment. It is final unless a **Release** is still due.
_Avoid_: Live, 已上线

**Released** (`zh-CN`: 已发布):
The final stage of a **Step** included in a published version of every affected **Release Target**.
_Avoid_: Live, 已上线

**Idea** (`zh-CN`: 想法):
A short proposal recorded by the Owner in a **Project** before promotion. Its text can span several lines.

**Idea Draft** (`zh-CN`: 想法草稿):
Text typed into an idea box and awaiting save as an **Idea**. It stays on the device until saved, one per **Project**, plus one shared by the sidebar and command palette **Ideas** panel.

**Capture idea** (`zh-CN`: 记想法):
The seed shortcut on the project header, or the floating button on a phone, that only opens an idea box saving to that **Project**.

**Ideas** (timeline stage, `zh-CN`: 想法):
The **Project** timeline section for saved **Idea** entries awaiting promotion. Also the panel opened from the sidebar seed icon or the command palette, which lists, records, edits, deletes, promotes and groups a chosen **Project**'s **Idea** entries from any page; only reordering stays in the timeline section. Below its **Idea** entries the panel also lists that **Project**'s **Promote** stage requirements until they move to **Develop**, so a promotion stays in sight after its requirement page is registered; each project tab counts both. The panel keeps the name **Ideas**.

**Candidate** (`zh-CN`: 候选):
A standalone **Step** registered by a session for assessment. The candidate state sits outside the **Step** track; candidates are reached from the buttons at the top of the project column's Requirements tab.

**Promote** (action, `zh-CN`: 立项):
Turn one or more **Ideas**, or one **Candidate**, into a requirement and start clarification.

**Group & Promote** (`zh-CN`: 归类立项):
A **Planning Session** that proposes groups of **Ideas** to the Owner and promotes each agreed group into one requirement.
Its dispatch dialog picks the clarification mode: “One session for all” questions each requirement in the same session; “One session per requirement” asks which requirement to clarify first and opens a dedicated clarification session for each chosen one. In either mode the Owner can switch a requirement to the other way, and the session opens clarification sessions through the board tool.

**Auto-promote** (`zh-CN`: 自动立项):
An opt-in option in the **Promote** and **Group & Promote** dispatch dialogs that lets the **Planning Session** group **Ideas** (when grouping), decide every open question, confirm the requirement, and split **Steps** without asking the Owner.

**Promote** (timeline stage, `zh-CN`: 立项):
The **Project** timeline section for requirements awaiting confirmation and confirmed requirements whose **Steps** are still to be planned.

**Develop** (`zh-CN`: 开发):
The **Project** timeline section for confirmed requirements with step planning finished or work already started and at least one **Step** still to merge. It includes unfinished small fixes before merge.

**Deploy** (timeline stage, `zh-CN`: 部署):
The optional stage for installing merged work in the project's own environment.
_Avoid_: 上线

**Release** (`zh-CN`: 发布):
The optional stage for publishing a version to users, after **Deploy** when enabled and before **Deliver**. Waiting for a version adds nothing to **Needs You**.
_Avoid_: 上线

**Deliver** (`zh-CN`: 落地):
The **Project** timeline section for completed requirements, with the primary affected version when available.

**Project timeline** (`zh-CN`: 项目时间轴):
The four, five or six stages from **Ideas** through **Promote** and **Develop** to **Deliver**. **Deploy** (sprout) and **Release** (five-petal flower) independently extend the path between **Develop** and **Deliver**.
_Avoid_: Landed

**Triage** (`zh-CN`: 分流; button when only **Needs Decision** remains: **Re-triage** / 重新分流):
A **Planning Session**'s pass over **Candidates**, one at a time by the candidate triage rules: it deletes, merges into a requirement, or moves to small fixes directly, and leaves only red-line items in **Needs Decision** with a suggestion and a one-line reason. Manual **Triage** / **Re-triage** from the **Candidates** page header and **Review** inspect **Needs Triage** and re-check **Needs Decision** (skipping candidates currently being promoted); **Auto-organize** and **Auto-advance** inspect only **Needs Triage**.
_Avoid_: 评估、复盘 (for this pass alone)

**Needs Triage** (`zh-CN`: 待分流):
The **Candidates** no **Triage** has looked at yet. Newly registered candidates land here.

**Needs Decision** (`zh-CN`: 待决策):
The red-line **Candidates** a **Triage** left for the Owner. Each carries a **Promote** or **Fix** suggestion with a one-line reason and shows **Promote**, **Fix**, and **Delete** buttons (the suggested one is solid), and never appears in **Needs You**.
_Avoid_: 决策 alone, 评估

**Fix** (`zh-CN`: 修补):
As a button on a **Needs Decision** candidate: move it into the project's small fixes without a session.

**Parallel Step Limit** (`zh-CN`: 并行步骤上限):
The maximum number of **Steps** a **Project** can have claimed at once on the current machine. The **Parallel Quota** governs test concurrency.
_Avoid_: 位子上限、线数上限、排活占位槽

**Difficulty** (`zh-CN`: 步骤难度):
A **Step**'s risk and complexity tier: `easy`, `medium`, or `hard` (`zh-CN`: 简单 / 中等 / 困难). Any **Step** matching a **Hardness Criterion** is `hard`.

**Step Type** (`zh-CN`: 步骤类型):
Work category registered on a **Step** (`frontend`, `backend`, `architecture`, `docs`, `ops`; `zh-CN`: 前端 / 后端 / 架构 / 文档 / 运维). Multiple types are allowed; the first is primary and pairs with **Difficulty** to match the main session's recommended model.

**Hardness Criterion** (`zh-CN`: 困难判定项; UI label: Why hard / 困难原因):
One of four conditions that classify a **Step** as `hard`: "Approach undecided" (方案未定), "High-risk change" (高风险变更), "Cross-repo or protocol change" (跨仓库或协议变更), and "Concurrency and timing" (并发与时序). The board shows only matching canonical names.

**Needs You** (`zh-CN`: 待你处理):
Items inside one **Project** that require the Owner's action. They show on the **Project** pane, and their count is the orange badge on that project's list row and icon. There is no cross-project summary page.
_Avoid_: Decisions, To-dos, Waiting, Blocked, Exceptions, Stuck, 拍板、待办、等你、挡路、异常、卡住

**Needs Answers** (`zh-CN`: 等你澄清; action: Clarify / 澄清):
A **Needs You** item for an unfinished requirement awaiting the Owner's clarification.
_Avoid_: Unconfirmed (in UI), Ask later, 待敲定（界面上）、轮到时再问

**Clarifying** (`zh-CN`: 澄清中):
The status of a running **Planning Session** clarifying an unconfirmed requirement. On the project timeline's requirement row it appears as a clickable session line under the item ("Clarifying: <session name>", or the session's live state when it is not running) that opens the linked clarification session; on the requirement detail card it stays a button. While the session is running and not waiting on a question card or an approval, the requirement leaves **Needs You**: the row reads Clarifying, the **Project timeline**'s **Promote** icon turns the running blue with a spinning ring, the project's orange badge stops counting it, and the requirement detail drops its **Needs Answers** card while its header keeps the live session line. When the session asks again, waits for an approval, or stops (turn finished, idle or error) before the requirement is confirmed, all of them return at once.

**Auto-clarify** (`zh-CN`: 自动澄清):
An opt-in option in the **Needs Answers** clarification dispatch dialog that lets the **Planning Session** decide every remaining open question, confirm the requirement, and split **Steps** without asking the Owner.

**AI-drafted** (`zh-CN`: AI 拟定):
A badge on a requirement (and on an active **Auto-promote** or **Auto-clarify** session) indicating that it carries AI-made decisions not yet checked by the Owner.
_Avoid_: Auto (on a requirement; collides with the **Automatic** deploy method), Auto-decided, 自动（用于需求标记时，与部署方式 **Automatic** 撞词）、自动定

**Detailing** (`zh-CN`: 细化中):
The status of a running **Planning Session** that is breaking a confirmed requirement into **Steps**. On a requirement row it means no **Step** has started and a **Planning Session**'s current turn has written the requirement page or one of its step files; the row stays in **Promote** until that turn ends, with a clickable session line under the item ("Detailing: <session name>") that opens the session. On the requirement detail card for a requirement with no **Steps** it stays a button. A **Step** that hasn't started can be detailed on its own, in a fix or in a requirement that is already in **Develop**. The item stays in **Develop** with a line for that **Step** under it ("Detailing: <step name>", or turn finished, or waiting for a reply), and the step list gives the **Step** a spinner and a "Detailing" button that opens the session. Detailing a **Step** doesn't count as a running **Step** in the project's in-progress count.

**Needs Reply** (`zh-CN`: 等你回话; action: Reply / 回话):
A **Needs You** item for an approval or answer awaited by a work session or one of its subagents, including a pending **Question Card** in a **Planning Session**. Reply opens the waiting subagent when it has its own session.

**Question Card** (`zh-CN`: 提问卡):
A set of questions with optional shared background in a **Planning Session** or a **Needs Response** item, with one open question for a plain-text request. The current device keeps unsubmitted choices and notes, and the Owner can review past answers in the conversation or review, edit, and reopen inbox responses in **To Digest**.

**Open Session** (`zh-CN`: 前往会话):
The board action that opens a linked unarchived Paseo session when it is running, idle, or errored; sessions waiting for approval or an answer use "Reply" (回话).

**Extra Instructions** (`zh-CN`: 补充要求):
What the Owner writes for one session in the confirmation dialog when dispatching it. It is appended to the end of that session's start prompt and counts as the Owner's words.
_Avoid_: Additional requirements, Extra requirements, 附加要求、额外要求

**Needs Response** (`zh-CN`: 等你答复; action: Respond / 答复):
A **Needs You** item for a question or decision that requires a written response from the Owner. The Owner replies on the board with a **Question Card**, including a single open question for a plain-text request, or settles it through **Discuss**, which clears it directly.

**Your To-Do** (`zh-CN`: 等你去办; action: Done / 办完):
An action the Owner must perform in person. The Owner can add a note when marking it done on the board, or use **Discuss** to work out what to do and how; that session clears it only when the Owner confirms it is done or agrees to cancel it.

**Discuss** (action, `zh-CN`: 讨论):
Open a **Planning Session** to talk one **Needs Response**, **Your To-Do** or **To Digest** item through with the Owner. Once settled, the session records the outcome in the plan and clears the item directly, without passing through **To Digest**.
_Avoid_: Chat, Talk it over, 开聊、聊聊

**Discussing** (`zh-CN`: 讨论中):
The status of an inbox item whose **Discuss** session is running. Until that session is archived the item gets no second one and keeps its board actions; its entry reads Reply (回话) while the session waits for an answer or approval, and **Open Session** when it is idle, finished or errored.

**Needs Reassigning** (`zh-CN`: 等你重派; action: Reassign / 重派):
A **Needs You** item for a **Step** with an unhandled merge failure or session error and no active session handling it.
_Avoid_: Stuck, Merge failed, Paused (as the action-needed state), 卡住、合并失败、已暂停

**Ready to Deploy** (`zh-CN`: 等你部署; action: Deploy / 部署):
A **Needs You** item for a **Project** with merged but undeployed **Steps**, neither **Deploying** nor waiting on a deploy session in **Needs Reply**. It appears once per **Project**, as the card at the top of **Deploy**. While the **Project** is **Auto-deploy Queued**, it shows as that instead and is not counted in **Needs You**.
_Avoid_: 等你上线

**Auto-deploy Queued** (`zh-CN`: 待自动部署; action: Manual deploy / 手动部署):
A **Project** with merged but undeployed **Steps** while an **Auto-advance** run with automatic deployment is still working, not deploying or waiting for deploy approval, and has not used up its automatic retries. Under **Deploy as items finish** this holds even when the waiting **Steps** belong to requirements not yet fully merged. The card at the top of **Deploy** reads “Auto-deploy queued: N steps” with the run's timing below it; it and the **Deploy List** and **Step** deploy buttons become a secondary outlined “Manual deploy”, and the **Project** leaves the **Needs You** count. Clicking “Manual deploy” first asks: “Open session” goes to the run, “Deploy now” continues to the usual deploy dialog. Once the run finishes, stops working, or its automatic deployment fails after the last retry, the **Project** is back to **Ready to Deploy**.
_Avoid_: 待自动上线

**Deploying** (`zh-CN`: 部署中):
A **Project** with a deployment in progress through **Auto-advance**, a deploy session, or a deploy command. Its deployment row is at the top of **Deploy**.
_Avoid_: Releasing, Publishing, 上线中、发布中

**Deploy List** (`zh-CN`: 待部署清单):
The list of all merged, undeployed **Steps** in a **Project**, grouped by requirement with a "Deploy" entry point.
_Avoid_: Pending deploy, Waiting deploy list, 待上线清单、去等上线、等上线清单

**Deployment history** (`zh-CN`: 部署记录):
Past deployments of a **Project** to its own environment.
_Avoid_: 上线记录

**Release Session** (`zh-CN`: 发布会话):
A session the Owner starts from the board or terminal to review pending changes, confirm versions, publish and close out the **Release**. A separate setup session configures the **Release Method**.

**Releasing** (`zh-CN`: 发布中):
The status of a **Project** while a **Release Session** is running. Like **Deploying**, it describes activity and leaves **Step** stages unchanged.
_Avoid_: Deploying, 部署中

**Release List** (`zh-CN`: 待发布清单):
The merged or deployed **Steps** awaiting publication and the **Release Targets** they affect, with a “Release” entry point that starts a **Release Session**.

**Needs Setup** (`zh-CN`: 等你配置; action: Configure / 配置):
A **Needs You** item for a **Project** that has not yet chosen a **Deploy Method**. On the **Project** pane it is a banner above the timeline, not a timeline row.

**Running Indicator** (`zh-CN`: 进行中指示):
The trailing icons on the Paseo sidebar's **Projects** row. Each stage with sessions running or waiting for the Owner's reply across all projects shows its stage icon (tilling for **Promote**, watering for **Develop**, sprout for **Deploy**, blossom for **Release**) inside a ring, followed by a count: planning sessions, **Steps** in progress, **Projects** **Deploying**, and release sessions (including setting up the **Release Method**). A session waits for a reply when it sits on a question card or an approval request (the same rule as **Needs Reply**); finished, idle and errored sessions are not counted. With only running sessions the ring spins in the stage colour; with only waiting ones it is a still warning-orange ring around an orange icon and count; with both, the stage-coloured ring spins around an orange icon and the count turns orange. Stages with nothing running or waiting are hidden. On desktop with a mouse, hovering a stage icon opens a menu right under the row listing that stage's sessions, grouped by **Project** in the Owner's project order, with waiting sessions first in each group on an orange tint, an orange dot and a status tag (questions left, or Needs reply); sliding to the next icon switches stage. Each group folds from its header (remembered on the device; a folded group with waiting sessions shows an orange dot and count) and has “Open ›” for the **Project** page. Clicking a session opens it in Paseo (a subagent waiting for approval opens directly); a **Step** or deploy running in a terminal, with no Paseo session, opens its place on the board instead. Clicking the icon itself still opens the **Projects** page. On phones and narrow windows, tapping a stage icon opens the same menu in Paseo's standard bottom sheet (65% of the screen, pulled up to 90%) with roomier rows for touch; with one stage running its header reads that stage and count (“Steps in progress · 2”), with several it reads “Running sessions” and stage tabs stay pinned above the scrolling list. On wide touch screens without a mouse, tapping a stage icon opens it in a popover beside the sidebar, at most 416 px tall, with stage tabs. It has no **Needs You** count. Every spinner in the plugin turns on Paseo's shared running-ring clock (900 ms, 27 steps, anchored at the page timeline's zero), so they stay in phase with each other and with Paseo's own rings, and stays still when the system reduces motion.

**Project Bar** (`zh-CN`: 项目栏):
How the **Projects** page lays out the project list, chosen per device from three icons at the far left of the top bar: a list on the left (左侧项目列表), an icon strip on the left (左侧小图标条), or an icon strip in the top bar (顶栏小图标条). All three share one project order, and each can be reordered by dragging.

**In Progress** (`zh-CN`: 进行中):
A **Step** whose work session or one of its subagents is running, with no pending approval or answer. Used in counts like "N steps in progress" (进行中 N 步) on the sidebar and overview; never used as a section heading.
_Avoid_: Working, Running (for step counts), In development (in UI), 在做、在跑、开发中（界面上）

**Needs Details** (`zh-CN`: 待细化; action: Detail / 细化):
The row status of a confirmed requirement with no **Steps**, or of work whose registered **Steps** still need details.

**Ready** (`zh-CN`: 待开工; action: Start / 开工):
The theme-accent state (Paseo `accent`) on a requirement row with a **Detailed** step that can start immediately. When all its **Detailed** steps are blocked, the row shows gray **Detailed** (已细化) with the reasons on hover. `pg next` uses Ready to start (待开工) for its claim queue.
_Avoid_: Available, Startable, 可开工

**Ready to Resume** (`zh-CN`: 待接手; action: Resume / 接手):
The theme-accent state (Paseo `accent`) on a requirement row with a paused **Step** available to **Resume** immediately. The step has an unmerged branch and no session handling it.
_Avoid_: Resumable, 可接手

**Resume** (`zh-CN`: 接手):
Continuing a paused **Step** with an unmerged branch after an explicit pause or after the previous session closed, was archived, or exited.

**Session Idle** (`zh-CN`: 会话空闲):
A marker for a **Started** step whose matched session remains open, with the session and its subagents all inactive. Use **Open Session** to continue in the existing session.

**Depends On** (`zh-CN`: 前置步骤):
A prerequisite **Step** that must merge into `main` before another **Step** can start; once merged, the dependent **Step** unlocks automatically.
_Avoid_: Prerequisite step (in UI), 前置步

**Needed By** (`zh-CN`: 后续步骤):
Other **Steps** that list the current **Step** under **Depends On** and wait for it to merge; derived automatically by machine, never hand-written.
_Avoid_: Follow-up step (in UI), 后续步

**Other** (`zh-CN`: 其他):
The eyebrow of the page that opens from the buttons at the top of the project column's Requirements tab: **Candidates**, **Follow-ups** or **To Digest**. It is no longer a section below the **Project** timeline; small fixes stay on the timeline and land in Deliver's “Earlier” once done.
_Avoid_: Misc, 别的

**Follow-ups** (`zh-CN`: 待跟进; protocol: `nonurgent`):
Pending inbox items that wait for the Owner to respond or act but block no active **Step**; reached from the buttons at the top of the project column's Requirements tab. Each can be handled on the board or through **Discuss**.
_Avoid_: Non-urgent to-dos, 不急的待办

**To Digest** (`zh-CN`: 待消化; protocol: `resolved`):
Inbox items the Owner has answered or marked done, whose outcomes are waiting to be recorded in the plan by a **Planning Session**, either together or one at a time through **Discuss**.

**Sync Conflict** (`zh-CN`: 同步冲突):
A plan sync state where local and remote changes need reconciliation. The board can dispatch a **Planning Session** to resolve it.

**Completed** (`zh-CN`: 已完成):
The final **Step** stage upon merge when neither **Deploy** nor **Release** is required.
_Avoid_: Done, Recently finished, 做完、最近完成

**Project Data** (`zh-CN`: 项目数据):
The metrics tab beside "Requirements" on a **Project** page, opening with the **Review** button and the date of the last **Review**, then showing codebase size, test duration in CPU seconds, daily merges, deployment and release history, **Code Health**, and reconciliation notes.
_Avoid_: Transparency, Activity, Details, 透明度、动态、详情

**Dependency Graph** (`zh-CN`: 依赖图):
The **Project** tab alongside "Requirements" and **Project Data** (labeled "Graph" in English so three tabs fit a narrow column), also available through `pg graph`. It groups unmerged **Steps** into prerequisite waves and independent steps and shows their scope overlaps.

**Review** (`zh-CN`: 复盘):
An Owner-triggered pass over one **Project** following the fixed review checklist, started from the button at the top of **Project Data** or by a schedule the Owner adds. Completing the checklist records the review date that **Project Data** shows.
_Avoid_: Weekly review, Retro, 周复盘

**Step Merges** (`zh-CN`: 步骤合并):
A registered **Step**, including a standalone fix or an archived step, contributes one merge to **Project Data** and **Review** once all its declared branches have merged into main and at least one branch merge was non-empty. The count is attributed to the day of the step's latest non-empty branch merge.

### Model Table

**Model Table** (`zh-CN`: 模型表):
The per-machine table of which model, and optionally which permission mode, each kind of session uses: a local default table plus per-project overrides of single cells. The settings page groups it into three tabs: Steps (`zh-CN`: 步骤开发), Planning & ops (`zh-CN`: 规划与运维) and Default modes (`zh-CN`: 默认权限).

**Session Cell** (`zh-CN`: 会话格):
A **Model Table** cell for sessions that are not step work: Planning (`zh-CN`: 规划), Promote & clarify (`zh-CN`: 立项与澄清), Step detailing (`zh-CN`: 步骤细化), Retrospective (`zh-CN`: 复盘) and Deploy & release, including setup (`zh-CN`: 部署与发布). When unset, the first three follow Planning and Deploy & release follows the Fallback (`zh-CN`: 兜底); in the local default table a set one can be restored to following.
_Avoid_: Planning row (for all five), 规划格（泛指五格时）

**Cell Mode** (`zh-CN`: 单格权限):
A permission mode saved on one **Model Table** cell for the provider it currently uses. It applies before the provider's default mode, is ignored once the cell switches provider, and does not exist for review cells.
_Avoid_: Mode override row, 权限覆盖表

### Deployment and release

**Deploy Method** (`zh-CN`: 部署方式):
How a **Project** or repository installs merged work in its own environment. The choices are **Automatic**, **Manual** and **None**.
_Avoid_: 上线方式

**Deploy Scope** (`zh-CN`: 部署范围):
Who sees a deployment record. **Local** (`zh-CN`: 本机) keeps it on the deploying machine and **Shared** (`zh-CN`: 共享, default) synchronizes it with the team.

**Release Method** (`zh-CN`: 发布方式):
How a **Project** or repository publishes versions to users. The choices are **Automatic**, **Manual** and **None**.

**Release Target** (`zh-CN`: 发布目标):
An independently versioned package in a repository, identified by its paths and version tag prefix. The primary affected target supplies the version shown in **Deliver**, falling back to the first affected target.

**Automatic** (`zh-CN`: 自动):
A **Deploy Method** or **Release Method** with a command for the corresponding stage.

**Manual** (`zh-CN`: 手工):
A **Deploy Method** or **Release Method** where a session follows the project's instructions.

**None** (`zh-CN`: 不部署 / 不发布):
The default for each optional stage in a new **Project**. The **Step** skips that stage.
_Avoid_: 不上线, Live on merge, 合进主干就算生效

### Code Health

**Code Health** (`zh-CN`: 代码健康; config key: `health`):
Measuring repository quality with **Metrics**, covering **Architecture Health** and **Test Health**.
_Avoid_: Gate, Ratchet, Hard gate, 门禁、棘轮、硬闸

**Architecture Health** (`zh-CN`: 架构健康; config key: `arch`):
**Code Health** for production code structure, such as file sizes and module dependencies.

**Test Health** (`zh-CN`: 测试健康; config key: `test`):
**Code Health** for test volume, runtime, and stability.

**Test Suite** (`zh-CN`: 测试套):
A set of tests run by one command and sharing one full-suite **Time Limit**.

**Not measured** (`zh-CN`: 没量到):
The status of a measurable **Metric** whose current measurements or machine ratio are missing. **Measure** fills the gap.

**Unsupported** (`zh-CN`: 不支持):
The status of a **Metric** the test framework or runtime cannot measure. It leaves the **Test Health** group free to report the measurable metrics and prevents setting the unsupported metric to `block`.

**Measure** (`zh-CN`: 补测):
A user-triggered operation that runs each missing **Test Suite** in a clean temporary main-branch checkout and obtains any missing machine ratios. It runs in the background outside agent sessions.

**Metric** (`zh-CN`: 指标; config key: `metric`):
A well-defined quality measurement belonging to a **Group** with an independent **Level**.

**Group** (`zh-CN`: 组; config key: `group`):
A set of **Metrics** sharing a master switch and a **Baseline**.

**Level** (`zh-CN`: 档):
How a **Project** handles a **Metric**: `off` (关闭, skips measurement), `warn` (提醒, reports issues), or `block` (拦截, fails checks).
_Avoid_: Watch, Promote, 软看、升格

**Baseline** (`zh-CN`: 基线; config key: `baseline`):
The prior reference value that an only-improve **Metric** is compared against.

**Time Limit** (`zh-CN` 时长上限, config key `budget`):
The maximum CPU time for a full **Test Suite** or a single test class, expressed in reference-machine seconds.
_Avoid_: Budget, 时长预算

**Fast Test** (`zh-CN`: 快测试):
A test class that does not spawn subprocesses at runtime.

**Slow Test** (`zh-CN`: 慢测试):
A test class that spawns at least one subprocess at runtime, constrained in count by the **Baseline**; the default check runs both **Fast Tests** and **Slow Tests**.

**Parallel Quota** (`zh-CN`: 并行额度):
The shared pool of test concurrency slots used by all **Projects** on one machine.

**Reference Machine** (`zh-CN`: 基准机):
The machine whose speed serves as the reference when scaling test timings across hosts.

### Checks

**Commit Stamp** (`zh-CN`: 提交凭证):
A record proving that every required check section passed for a commit; verified when pushing to `main`.
_Avoid_: Section stamp (when referring to a Commit Stamp), 段凭证（指提交凭证时）

**Section Stamp** (`zh-CN`: 段凭证):
A record noting which content a single check section passed on, reusable by later checks to verify that section's result.
_Avoid_: Commit stamp (when referring to a Section Stamp), 提交凭证（指段凭证时）

### Installation

**Detach** (`zh-CN`: 取消接入):
Detach a **Project** from Project Garden on this machine and mark it **Ignored**. Its plan stays available for re-onboarding by default.

**Toolchain** (`zh-CN`: 工具链):
The Project Garden skills, `pg` command, and repository Git hooks installed on a machine.
_Avoid_: Plugin, tool bundle

**Self-contained Plugin Package** (`zh-CN`: 自包含插件包):
A Paseo distribution with the `pg` command and core skills included for installing the **Toolchain**.

**Pre-uninstall Cleanup** (`zh-CN`: 卸载前清理):
Removal of the installed **Toolchain** before removing the Paseo plugin. Local plans are retained by default.
_Avoid_: Plugin uninstall, data purge
