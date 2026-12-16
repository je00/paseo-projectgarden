// 派出去的会话的名字和开场白，按项目语言出（server/guard.ts 拼）。中文照原来的字，英文写给编码代理看；都不用称呼，
// 要人拍板的说 Owner（中文用无称呼的动宾句）。命令、路径、步名、项目名由 guard.ts 拼好传进来，这里只管字。
import type { AutoDeployTiming, PlanMode } from "../../shared/board";
import type { ProjectLang } from "./lang";

export interface SessionWords {
  plan: Record<PlanMode, (project: string, timing: AutoDeployTiming | null) => string>;
  planExtra: string;
  dontArchive: string;
  rules: { root: string; worktree: string; sub(root: string): string };
  planAt(plan: string): string;
  readFirst(paths: string): string;
  /** 步（--step）或需求（--req）带附件时开场白末尾那一句：先看清单，要看内容再取；不带附件内容。 */
  attachments(flag: "--step" | "--req", slug: string): string;
  here: { root(branch: string): string; sub(repo: string, branch: string): string };
  /** 几条命令并列。 */
  list(items: string[]): string;
  handover: {
    inWorktree(here: string, start: string, others: string | null): string;
    outside(starts: string, many: boolean): string;
    /** 不知道分支时那条命令：start 是带 <分支> 占位的命令，show 是查分支的命令。 */
    unknownBranch(start: string, show: string): string;
    branchPlaceholder: string;
  };
  start: {
    intro(project: string, name: string, step: string): string;
    inWorktree(here: string, take: string, others: boolean, kept: boolean): string;
    outside(take: string): string;
    end: string;
  };
  takeover: {
    intro(project: string, name: string, step: string, why: string): string;
    reassignWhy: string;
    reassignRecorded: string;
    /** 接手、主动暂停的（pg 的 resume_kind 是 paused 或没给）：原来的会话让出了位子。 */
    resumeWhy: string;
    resumeRecorded: string;
    /** 接手、原来的会话已经结束的（resume_kind 是 orphan）：归档或退出了，分支和工作副本还在。 */
    orphanWhy: string;
    reassignCheck: string;
    resumeCheck: string;
    orphanCheck: string;
    next(handover: string, check: string, kept: boolean): string;
    end: string;
  };
  clarify: { intro(project: string, title: string, req: string): string; next(confirm: string): string; end: string };
  /**
   * 想法上的「立项」：先用 pg req add --from-idea 把想法立成需求（原话由 pg 从想法里取），再跟澄清一样追问到清楚、拆步。
   * 勾了几条一起立的（ideas 不止一条）：每条给一次 --from-idea，一起立成一条需求，原话 pg 按记录先后逐条放进原始需求。
   * add 是那条带短名、标题占位的命令；original 是一条时引原话前那句，originals 是几条时的，ideaHead 是几条时每条原话上面那行。
   */
  promote: {
    intro(project: string, ideas: string[]): string;
    original: string;
    originals: string;
    ideaHead(id: string): string;
    add(add: string, many: boolean): string;
    next(confirm: string): string;
    end: string;
    /** 命令里的两个占位：短名、标题。 */
    slug: string;
    title: string;
  };
  /**
   * 想法段头的「归类立项」：开场白逐条列出派的那一刻想法区的全部想法（编号、原话，每条上面一行照 promote.ideaHead），
   * 先在会话里给出分组、等项目负责人同意，再每组一条 pg req add … --from-idea …，然后逐条追问；没分进组的留在想法区。
   * add 是那条带短名、标题、编号占位的命令（编号占位是 id）。tool 把看板工具 pg_dispatch 和它的参数写成一句，交给 next、split 的 open。
   * 两种澄清方式：所有需求一个会话照 next 逐条问（说要单独开的替他开），每条需求一个会话照 split 先问先澄清哪条、替他开。
   */
  group: {
    intro(project: string, count: number): string;
    id: string;
    propose: string;
    add(add: string): string;
    tool(args: string): string;
    next(confirm: string, open: string): string;
    split(confirm: string, open: string): string;
    end: string;
    splitEnd: string;
  };
  /**
   * 待决策的候选上的「立项」：读候选正文，用候选的短名 pg req add 建需求（原话照抄候选），pg step rm 删掉候选，再跟澄清一样追问、拆步。
   * 几个占位：original 是 --original 的原话，why 是删候选的理由。
   */
  promoteCandidate: {
    intro(project: string, name: string, step: string): string;
    read(show: string): string;
    add(add: string): string;
    remove(rm: string): string;
    next(confirm: string): string;
    end: string;
    original: string;
    why: string;
  };
  detail: {
    introStep(project: string, name: string, step: string): string;
    introReq(project: string, title: string, req: string): string;
    nextStep(detail: string): string;
    nextReq: string;
    end: string;
  };
  /** 开工、接手、重派时带上的、还没消化的事。 */
  resolved: {
    intro(count: number): string;
    /** 一件的头一行：短名、答复了还是办完了、处理时刻（「12-01 14:03」，没有是 null）。 */
    head(id: string, ask: boolean, at: string | null): string;
    prompt: string;
    response: string;
    note: string;
    noNote: string;
  };
  /** 待消化页的「消化」：skip 点名正被单独讨论、这次不收的事，没有就不写这一行。 */
  digest: { intro(project: string, count: number): string; skip(slugs: readonly string[]): string; list: string; clear: string; end: string };
  /**
   * 等你答复、等你去办、待消化单条上的「讨论」：intro 照事项是哪种说，draft 是从弹窗带来的草稿上面那句（草稿逐行引用），
   * read 先读最新状态和版本，talk 当面讨论、只改计划，close 照三种收法写（待处理只带 --why，待消化只带 --rev；
   * 等你去办没有负责人明确确认绝不清除）。
   */
  discuss: {
    intro(project: string, slug: string, which: DiscussWhich): string;
    draft: string;
    read(show: string, rev: string): string;
    talk: string;
    close(which: DiscussWhich, slug: string): string;
    end: string;
  };
  sync: { intro(project: string): string; files(files: string[]): string; recorded: string; next: string; end: string };
  deploy: { intro(project: string): string; next: string; end: string };
  health: { intro(project: string): string; next: string; end: string };
  initialCommit: { intro(project: string): string; next: string };
  /** 「等你配置」横幅派的配部署方式；scope 接在第 2 条下面，讲本机还是共享记部署。 */
  configure: { intro(project: string): string; next: string; scope: string; end: string };
  /** 项目数据页发布记录处的「配发布方式」：照 release.md「Setting the release method」配，配置本身不发布。 */
  configureRelease: { intro(project: string): string; next: string; end: string };
  release: { intro(project: string, mode: "auto" | "manual"): string; next: Record<"auto" | "manual", string>; end: string };
  /** 项目数据页顶上的「复盘」：照规则技能的清单走一遍，最后 pg review --mark 记一笔（页上的「最近复盘」照它）。 */
  review: { intro(project: string): string; next: string; end: string };
  /**
   * 候选页的「分流」「重新分流」：照规则技能「Candidate triage rules」过待分流、按最新主干重过待决策，规则本身不抄进来。
   * intro 照两组条数说（待决策只算这次要重过的）；skip 点名正在立项、这次不动的待决策，没有就不写这一行。
   */
  triage: { intro(project: string, pending: number, decision: number): string; skip(names: readonly string[]): string; next: string; act: string; end: string };
  /** 确认框里写了补充要求：开场白最后单起一段，这句引导、下面逐行引原文。 */
  extra: string;
  /**
   * 确认框勾了「自动立项」「自动澄清」的开场白：不追问，规矩只引 dev-workflow `references/planning.md`「Auto promotion」，
   * 不抄进来；补充要求照旧接 extra 那段，算项目负责人的话。promote、candidate、clarify 换掉各自的头一句（clarify 的
   * viaGroup：勾了自动的归类会话开的），decide 换掉追问那一条（n 是第几条，confirm 是带 --skill auto 的敲定命令），
   * end 换掉收尾；建需求、删候选那几条照旧。group 整段换成自动版：自己分组、每条想法都分进组，多于一组时用 pg_dispatch
   * 开自动澄清会话后结束，只有一组自己接着定。
   */
  auto: {
    promote(project: string, ideas: string[]): string;
    candidate(project: string, name: string, step: string): string;
    clarify(project: string, title: string, req: string, viaGroup: boolean): string;
    decide(n: number, confirm: string): string;
    /** 候选立项的敲定命令后面那句：短名另起了就换。 */
    renamed: string;
    end(n: number): string;
    group: { intro(project: string, count: number): string; propose: string; add(add: string): string; next(confirm: string, open: string): string; end: string };
  };
}

/** 讨论的事项是哪种：待处理的等你答复（ask）、等你去办（todo），或待消化的（resolved）。 */
export type DiscussWhich = "ask" | "todo" | "resolved";

const ZH_KEPT = "；合完工作副本留着，不用换目录";
const EN_KEPT = "; the worktree stays after the merge, so there's no need to change directories";
const ZH_UNATTENDED = "全程不等人，要项目负责人拍板的事记进「待你处理」。用中文汇报。";
const EN_UNATTENDED = "Work without waiting for the Owner. Record decisions for the Owner in Needs you. Report in English.";
const zhConfirm = (confirm: string, renamed = false) =>
  `确认无误后执行 ${confirm}（${renamed ? "若改了短名，请用新短名。" : ""}仅在配置的 \`grill_skill\` 不可用而改用内置追问时加 \`--skill pg-grill\`）`;
const enConfirm = (confirm: string, renamed = false) =>
  `once confirmed, run ${confirm} (${renamed ? "use the new short name if you renamed it, and " : ""}add \`--skill pg-grill\` only if the configured \`grill_skill\` was unavailable and you used the built-in skill)`;

const zh: SessionWords = {
  plan: {
    interactive: (p) =>
      `你是项目「${p}」的当面规划会话。照 dev-workflow 技能 \`references/planning.md\` 的「Interactive planning」做。`,
    organize: (p) =>
      `你是项目「${p}」的自动整理会话。照 dev-workflow 技能 \`references/planning.md\` 的「Auto-organize」做。${ZH_UNATTENDED}`,
    advance: (p, timing) =>
      `你是项目「${p}」的自动推进会话。照 dev-workflow 技能 \`references/planning.md\` 的「Auto-advance」做。${timing ? `已勾选「合并后自动部署」，时机是「${timing === "asap" ? "尽快部署" : "统一部署"}」。` : "未勾选「合并后自动部署」。"}${ZH_UNATTENDED}`,
  },
  planExtra: "以下是项目负责人随会话附上的原话。",
  dontArchive: "不要归档你自己这个会话。",
  rules: {
    root: "先读项目根的 CLAUDE.md（没有就读 AGENTS.md），照它的规矩做。",
    worktree: "先读工作副本根的 CLAUDE.md（没有就读 AGENTS.md），照它的规矩做。",
    sub: (root) => `先读项目根 \`${root}\` 的 CLAUDE.md（没有就读 AGENTS.md），再读同一目录的 CLAUDE.local.md（有的话），照它的规矩做。`,
  },
  planAt: (plan) =>
    `托管计划仓在 \`${plan}\`（也可用 \`pg plan path\` 查）。改完跑 \`pg plan push <你改的文件路径> …\`，路径相对计划仓或写绝对路径。如果 \`pg\` 报读不了或写不了计划仓，并提示会话沙盒限制，就申请在沙盒外重跑同一条命令；没人批准就停下说明。`,
  readFirst: (paths) => `开工先读：${paths}`,
  attachments: (flag, slug) =>
    `${flag === "--step" ? "这一步或所属需求" : "这条需求"}带了附件：先跑 \`pg attach list ${flag} ${slug}\` 看清单，要看内容用 \`pg attach show <路径> --out <文件>\`。`,
  here: { root: (branch) => `分支 \`${branch}\``, sub: (repo, branch) => `仓库 ${repo} 的分支 \`${branch}\`` },
  list: (items) => items.join("、"),
  handover: {
    inWorktree: (here, start, others) =>
      `你已经在这一步的工作副本里（${here}）：照技能 dev-workflow「Step session」用 ${start} 认下来就在这里做${others ? `；别的分支各跑一次 ${others}` : ""}`,
    outside: (starts, many) => `照技能 dev-workflow「Step session」接手：${starts}${many ? "，几个分支各跑一次" : ""}`,
    unknownBranch: (start, show) => `${start}（分支用 ${show} 查）`,
    branchPlaceholder: "<分支>",
  },
  start: {
    intro: (project, name, step) => `你是项目「${project}」做一步的会话，做步「${name}」（短名 ${step}）。`,
    inWorktree: (here, take, others, kept) =>
      `2. 你已经在这一步的工作副本里（${here}）：照技能 dev-workflow「Step session」用 ${take} 领下来就在这里做${others ? "（别的仓库的工作副本它照旧开好、打出路径）" : ""}，做完 \`pg land\` 合进主干${kept ? ZH_KEPT : ""}。`,
    outside: (take) => `2. 照技能 dev-workflow「Step session」：用 ${take} 领这一步，在它开的工作副本里做，做完 \`pg land\` 合进主干。`,
    end: "3. 被拒或领不到就结束，说明原因。",
  },
  takeover: {
    intro: (project, name, step, why) => `你接手项目「${project}」的步「${name}」（短名 ${step}）：${why}`,
    reassignWhy: "它出过错，原来的会话不在管了。",
    reassignRecorded: "出错时记下的：",
    resumeWhy: "它暂停了，原来的会话让出了位子。",
    resumeRecorded: "暂停时写的原因：",
    orphanWhy: "原来的会话已经结束（归档或退出），分支和工作副本还在，没人接着做。",
    reassignCheck: "先弄清哪里出的错",
    resumeCheck: "先核现场（分支到哪、暂停的原因还在不在）",
    orphanCheck: "先核现场（分支到哪、工作副本里有没有没提交的改动）",
    next: (handover, check, kept) => `2. ${handover}；${check}再接着做，做完 \`pg land\` 合进主干${kept ? ZH_KEPT : ""}。`,
    end: "3. 接不了就结束，说明原因。",
  },
  clarify: {
    intro: (project, title, req) => `你是项目「${project}」的规划会话：需求「${title}」（短名 ${req}）还没澄清，当面追问确认。`,
    next: (confirm) =>
      `2. 照技能 dev-workflow \`references/planning.md\`「Questioning」问到清楚为止，${zhConfirm(confirm)}；再照「Splitting into steps」拆步登记。`,
    end: "3. 写完就结束。",
  },
  promote: {
    intro: (project, ideas) =>
      ideas.length > 1
        ? `你是项目「${project}」的规划会话：项目负责人要把 ${ideas.length} 条想法（编号 ${ideas.join("、")}）一起立成一条需求，再当面追问确认。`
        : `你是项目「${project}」的规划会话：项目负责人要把一条想法（编号 ${ideas[0] ?? ""}）立成需求，再当面追问确认。`,
    original: "想法原话（只用来起短名和标题）：",
    originals: "这几条想法的原话，按记录先后（只用来起短名和标题）：",
    ideaHead: (id) => `编号 ${id}：`,
    add: (add, many) =>
      many
        ? `2. 起好短名和标题就跑 ${add}：几条想法一起立成一条需求，原话由 pg 按记录先后逐条放进原始需求，不要自己抄、不要用 \`--original\`。命令报其中有想法不在了（已经删了或立项了），就结束并说明。`
        : `2. 起好短名和标题就跑 ${add}：原话由 pg 从想法里取，不要自己抄、不要用 \`--original\`。命令报这条想法不在了（已经删了或立项了），就结束并说明。`,
    next: (confirm) =>
      `3. 照技能 dev-workflow \`references/planning.md\`「Questioning」问到清楚为止，${zhConfirm(confirm)}；再照「Splitting into steps」拆步登记。`,
    end: "4. 写完就结束。",
    slug: "<短名>",
    title: "<标题>",
  },
  group: {
    intro: (project, count) =>
      `你是项目「${project}」的规划会话：项目负责人要把想法区的想法归类，按类立成需求，再逐条当面追问确认。派出时有 ${count} 条空闲想法，照看板上的先后列在下面：`,
    id: "编号",
    propose:
      "2. 先用 `pg idea list` 核对开场清单，只给清单里仍存在的想法分组。派出时正在单独立项的想法已排除。清单外的想法不归这次分组。每组给一个标题、想法编号和一句理由，拿不准或不适合分组的想法可以留着。等项目负责人同意或照意见改完，再跑 `pg req add`。",
    add: (add) =>
      `3. 同意后每组跑一次 ${add}，组里每条想法给一次 \`--from-idea\`：原话由 pg 按记录先后逐条放进原始需求，不要自己抄、不要用 \`--original\`。命令报某条想法不在了，把它从组里拿掉再跑。没分进任何一组的想法留在想法区，不要删。`,
    tool: (args) => `\`pg_dispatch\`（参数 ${args}）`,
    next: (confirm, open) =>
      `4. 然后逐条照技能 dev-workflow \`references/planning.md\`「Questioning」问到清楚为止，${zhConfirm(confirm)}；再照「Splitting into steps」拆步登记。项目负责人说某条要单独开会话澄清，就调看板工具 ${open}替他开，这条你跳过不再问。`,
    split: (confirm, open) =>
      `4. 需求建好后先不追问。只建了一条，就直接照技能 dev-workflow \`references/planning.md\`「Questioning」问到清楚为止，${zhConfirm(confirm)}，再照「Splitting into steps」拆步登记。建了两条以上：列出每条需求的标题，推荐先澄清哪一条并用一句话说为什么，问项目负责人先澄清哪条；他可以回一条、几条、全部，或者先不澄清。回了哪几条，就调看板工具 ${open}一次开出来（每条一个会话，模型和权限沿用本会话），回先不澄清就不开；然后说清开了哪几条、各在看板「待你处理」里等他回话，没开的以后在看板上点那一行的「澄清」或回到这里再说一句都能开。之后他回来点名要开哪条，照样调这个工具。他坚持就在这里问，就在本会话里照上面的办法问他点的那几条。`,
    end: "5. 都写完就结束。",
    splitEnd: "5. 说完开了哪几条、在哪等回话就结束；在本会话里问的，都写完再结束。",
  },
  promoteCandidate: {
    intro: (project, name, step) =>
      `你是项目「${project}」的规划会话：项目负责人要把候选「${name}」（短名 ${step}）立成需求，再当面追问确认。`,
    read: (show) => `2. ${show} 读这条候选的名字和正文；命令报这一步不在了或已经不是候选（删了、转走了、立项了），就结束并说明。`,
    add: (add) =>
      `3. 起好标题就跑 ${add}：短名就用候选的短名（看板靠它把这个会话和新需求对上，被占了再另起），原话照抄候选的名字和正文。`,
    remove: (rm) => `4. 需求建好就跑 ${rm}，候选到此变成这条需求。`,
    next: (confirm) =>
      `5. 照技能 dev-workflow \`references/planning.md\`「Questioning」问到清楚为止，${zhConfirm(confirm, true)}；再照「Splitting into steps」拆步登记。`,
    end: "6. 写完就结束。",
    original: "<候选的名字和正文>",
    why: "已立为需求",
  },
  detail: {
    introStep: (project, name, step) => `你是项目「${project}」的规划会话：步「${name}」（短名 ${step}）待细化。`,
    introReq: (project, title, req) => `你是项目「${project}」的规划会话：需求「${title}」（短名 ${req}）已经敲定，还没拆步。`,
    nextStep: (detail) =>
      `2. 照技能 dev-workflow \`references/planning.md\`「Splitting into steps」把这一步写细（${detail} 补难度、类型、中了哪几问，\`pg step scope\` 补范围，正文写方案）。`,
    nextReq: "2. 照技能 dev-workflow `references/planning.md`「Splitting into steps」给这条需求拆步登记（`pg step add`）。",
    end: "3. 写完就结束。",
  },
  resolved: {
    intro: (count) =>
      `这一步有 ${count} 件项目负责人已经处理、还没写进文件的事，原话在下面。照原话做，跟步文件或需求页冲突时以原话为准；这些条目留给规划会话收，不要 \`pg inbox rm\`。`,
    head: (id, ask, at) => `[${id}] ${ask ? "答复" : "办完"}${at ? `于 ${at}` : ""}`,
    prompt: "事项：",
    response: "答复：",
    note: "备注：",
    noNote: "已办完，没写备注",
  },
  digest: {
    intro: (project, count) => `你是项目「${project}」的规划会话：有 ${count} 件项目负责人已经处理的事等着消化。`,
    skip: (slugs) => `另有 ${slugs.length} 件正被单独讨论，这次跳过不收：${slugs.join("、")}。`,
    list: "2. `pg inbox list --resolved` 看全部待消化的事和各自的版本，单件全文用 `pg inbox show <短名>`。逐件把答复或备注写进它点的需求页或步文件（没点的写进该写的地方）；原话里还有没定的分支，当面追问清楚再写。",
    clear: "3. 写完一件收一件：`pg inbox rm <短名> --rev <版本>`。被拒说明这件事在你读过之后改过，重新读了再办。不替项目负责人答复、修改或撤回。",
    end: "4. 都收完就结束。",
  },
  discuss: {
    intro: (project, slug, which) => {
      const what = which === "ask" ? "一件「等你答复」的事" : which === "todo" ? "一件「等你去办」的事" : "一件已经处理、等着消化的事";
      const goal = which === "todo" ? "先问清办什么、怎么办" : "商定细节后直接落进计划";
      return `你是项目「${project}」的讨论会话：项目负责人点了「讨论」，要就${what}（短名 ${slug}）跟你当面聊，${goal}。`;
    },
    draft: "项目负责人从弹窗切过来时带了一份没提交的草稿，原话在下面。这只是负责人的初步想法，不是最终答复，讨论时当参考：",
    read: (show, rev) =>
      `2. 先跑 ${show} 看这件事的全文、关联的需求和步、此刻的状态和版本（派出时是 ${rev}），记下读到的版本；再读它点的需求页或步文件。`,
    talk: "3. 跟项目负责人当面讨论，问到清楚为止；有几个选项或几个问题时用提问卡（pg_ask）。只改计划（需求页、步文件、收件箱），不改业务代码，不领步开工。",
    close: (which, slug) => {
      const why = `\`pg inbox rm ${slug} --why "<结论摘要>"\``;
      const rev = `\`pg inbox rm ${slug} --rev <你读到的版本>\``;
      const moved = `被拒说「收待消化的事要带 --rev」，说明负责人在看板上处理过了：重新 \`pg inbox show ${slug}\`、跟负责人核对后改用 ${rev}。`;
      if (which === "ask")
        return `4. 商定后把结论写进它点的需求页或步文件（需要时调整没开工的步的范围、做法，或补登步），带文件路径 \`pg plan push\`，再 ${why} 直接清掉，不绕道待消化。${moved}负责人决定先不定论的，这件事原样留着。`;
      if (which === "todo")
        return `4. 先讲清办什么、怎么办。没有项目负责人明确说「已办完」或「同意改方案、取消这件事」，绝不清除这件待办。负责人只是问清了、打算稍后再办：征得同意后可以把问清的操作步骤补写进 \`inbox/${slug}.md\` 并 \`pg plan push inbox/${slug}.md\`，待办留着。负责人确认已办完或同意取消：把结论写进它点的需求页或步文件，再 ${why}，被它挡住的步随之放行。${moved}`;
      return `4. 结合原问和负责人已提交的答复或备注讨论，商定后写进它点的需求页或步文件（需要时调整没开工的步，或补登步），带文件路径 \`pg plan push\`，再 ${rev}。被拒说明负责人在你读过之后在看板上改过或撤回了：重新 \`pg inbox show ${slug}\`、跟负责人核对后再办。负责人决定先不定论的，这件事原样留着。`;
    },
    end: "5. 落完盘或负责人说先放着就结束。",
  },
  sync: {
    intro: (project) => `你是项目「${project}」的规划会话：计划同步冲突了（本机和远端改了同一处），来把两边合成一版。`,
    files: (files) => `冲突文件：${files.join("、")}`,
    recorded: "同步时记下的：",
    next: "2. `pg plan status` 看冲突文件和远端的原话；在计划仓（`pg plan path`）里 `git rev-parse HEAD` 记下本机这一版的提交号，`pg plan pull --use-remote` 先用远端那一版（本机那一版备份在 `refs/pg/backup/<那个提交号>`），再对照备份把本机这边的改动逐处补回去，两边的内容都留下；补完用带文件路径的 `pg plan push`。拿不准怎么取舍的，用 `pg inbox add <短名> --kind ask` 登记。答复过、办完过的事用 `pg inbox respond` 或 `pg inbox done` 带原话重记。`inbox/resolved/` 只通过命令写入。",
    end: "3. 推上去就结束。",
  },
  deploy: {
    intro: (project) => `你是项目「${project}」的部署会话。`,
    next: "2. 照技能 dev-workflow `references/deploy.md`「Deploy session」，把主干上已合并、没部署的一起部署。",
    end: "3. 上完照 `pg deploy` 打印的汇报部署内容，然后结束。",
  },
  health: {
    intro: (project) => `你来给项目「${project}」配测试健康，只动这一个项目。`,
    next: "2. 照技能 projectgarden-rules `references/code-health.md`「Setting up test health」办：读项目怎么跑测试，先登记一步零碎修补领下来，在工作副本里 `pg health init` 写出各套测试，`pg health run --sample` 量满三趟能算数的，`pg health init --finish` 照现状起基线和预算、停在「提醒」，合进主干。不要把任何一项改成「拦截」（不跑 `--level block`、不加 `--levels default`），那由人在设置页上点。",
    end: "3. 交结果：开了哪几项、预算各是多少、现状离预算多远、哪几项数法稳可以点成拦截，然后结束。",
  },
  initialCommit: {
    intro: (project) => `在项目「${project}」根目录协助整理 Git 初始提交。`,
    next: "2. 核对 `.gitignore`、已有暂存内容和未追踪文件。给 Owner 列出拟新增的忽略规则、拟提交的文件路径及应排除的敏感文件和大文件。等 Owner 看过清单并明确确认后，再修改忽略规则、逐项暂存获准的文件、复核暂存区并本地提交。",
  },
  configure: {
    intro: (project) => `你来给项目「${project}」配部署方式。`,
    next: "2. 照技能 dev-workflow `references/deploy.md`「Setting the deploy method」配好（`pg deploy mode show` 看现在的），找不到依据的直接提问确认。",
    scope: "   部署记录存哪儿也一起问清：只有这台机器部署的用 `pg deploy mode set … --local`（只记在本机），几台机器都会部署的用 `--shared`（推到远端共享，第一次配不写时默认共享）。",
    end: "3. 配完就结束。",
  },
  configureRelease: {
    intro: (project) => `你来给项目「${project}」配发布方式。`,
    next: "2. 照技能 dev-workflow `references/release.md`「Setting the release method」配好（`pg release mode show` 看现在的，改用 `pg release mode set`、`pg release target set` 或 `pg release target rm`），找不到依据的直接提问确认。只配置，不发布任何版本；自动推进从不发布。",
    end: "3. 配完说清每个仓库的发布方式、发布目标和依据，然后结束。",
  },
  release: {
    intro: (project, mode) => `你是项目「${project}」的发布会话，发布方式是${mode === "auto" ? "自动" : "手工"}。`,
    next: {
      manual: "2. 照技能 dev-workflow `references/release.md`「Manual release session」办，先跑 `pg release status`。",
      auto: "2. 照技能 dev-workflow `references/release.md`「Automatic release session」办，先跑 `pg release --dry-run`。",
    },
    end: "3. 说清各目标发了哪个版本、推了哪些标签、还有哪些待办等负责人办，然后结束。",
  },
  review: {
    intro: (project) => `你是项目「${project}」的规划会话，按固定清单复盘这个项目。`,
    next: "2. 照技能 projectgarden-rules「Review (on demand, fixed order)」：先跑 `pg review`，再照 `references/reconciliation-and-review.md`「Review」的清单逐条办；清单最后一条 `pg review --mark` 记下这次复盘，看板上「最近复盘」的日期照它。",
    end: "3. 交结果：清单每条办了什么、哪些留给项目负责人定，然后结束。",
  },
  triage: {
    intro: (project, pending, decision) => {
      const head = `你是项目「${project}」的规划会话：候选里有`;
      if (!decision) return `${head} ${pending} 条待分流，逐条分流。`;
      if (!pending) return `${head} ${decision} 条待决策，按最新主干和现行规则重新分流。`;
      return `${head} ${pending} 条待分流、${decision} 条待决策，逐条分流待分流的，再按最新主干和现行规则重过待决策的。`;
    },
    skip: (names) => `另有 ${names.length} 条待决策正在立项，跳过不动：${names.map((n) => `「${n}」`).join("")}。`,
    next: "2. 照技能 projectgarden-rules `references/reconciliation-and-review.md`「Candidate triage rules」的「Triaging candidates」：`pg step list --candidate` 列出候选（没有分流记录的是待分流，有分流记录的是待决策），待分流的逐条过一遍，待决策的按最新主干和现行规则重过，正在立项的跳过；每条从上往下照那张表判断，先中先办。",
    act: "3. 前三种去向（删除、并入需求、转零碎修补）直接办，不先问，判定该删的一律直接删；只有踩了红线的才用 `pg step triage` 记下或改写建议（`promote` 或 `fix`，不写 `delete`）和一句点明哪条红线的理由，留给项目负责人在看板的「待决策」里定。",
    end: "4. 最后交一张逐条的汇总：每条候选的名字、去向、理由，然后结束。",
  },
  extra:
    "派这个会话时项目负责人写了补充要求，原话在下面，算作项目负责人的话：跟步骤文件冲突时以它为准；超出这次范围的新要求，照技能 dev-workflow「When the Owner asks for something」登记成新需求；改变了做法的，照规矩写进计划。",
  auto: {
    promote: (project, ideas) =>
      `你是项目「${project}」的自动立项会话：项目负责人在确认框勾了「自动立项」，要把${ideas.length > 1 ? ` ${ideas.length} 条想法（编号 ${ideas.join("、")}）一起立成一条需求` : `一条想法（编号 ${ideas[0] ?? ""}）立成需求`}，不追问，由你自己定选项、写需求、拆步。`,
    candidate: (project, name, step) =>
      `你是项目「${project}」的自动立项会话：项目负责人在确认框勾了「自动立项」，要把候选「${name}」（短名 ${step}）立成需求，不追问，由你自己定选项、写需求、拆步。`,
    clarify: (project, title, req, viaGroup) =>
      `你是项目「${project}」的自动澄清会话：需求「${title}」（短名 ${req}）还没澄清。${viaGroup ? "项目负责人在「归类立项」的确认框勾了「自动立项」，这个会话由归类会话开出" : "项目负责人在确认框勾了「自动澄清」"}，不追问，由你自己定选项、写需求、拆步。`,
    decide: (n, confirm) =>
      `${n}. 照技能 dev-workflow \`references/planning.md\`「Auto promotion」做：不问项目负责人、不等回话，问题都由你自己定；写满需求页后执行 ${confirm}，再照「Splitting into steps」拆步登记。`,
    renamed: "（短名另起了就换成另起的）",
    end: (n) => `${n}. 拆完步就结束。`,
    group: {
      intro: (project, count) =>
        `你是项目「${project}」的自动归类立项会话：项目负责人在确认框勾了「自动立项」，要把想法区的想法归类、按类立成需求，不追问，由你自己定分组和选项、写需求、拆步。派出时有 ${count} 条空闲想法，照看板上的先后列在下面：`,
      propose:
        "2. 照技能 dev-workflow `references/planning.md`「Auto promotion」的「Auto Group & Promote」做。先用 `pg idea list` 核对开场清单，只给清单里仍存在的想法分组；派出时正在单独立项的想法已排除，清单外的想法不归这次分组。自己分组，不等项目负责人同意，清单里每条想法都分进某一组（单独一条也算一组）。",
      add: (add) =>
        `3. 每组跑一次 ${add}，组里每条想法给一次 \`--from-idea\`：原话由 pg 按记录先后逐条放进原始需求，不要自己抄、不要用 \`--original\`。命令报某条想法不在了，把它从组里拿掉再跑。`,
      next: (confirm, open) =>
        `4. 建了两条以上：调看板工具 ${open}一次给每条各开一个自动澄清会话（模型和权限沿用本会话），说清开了哪几条、没开成的和原因，然后结束。只建了一条：在本会话里照「Auto promotion」接着定，不问项目负责人、不等回话；写满需求页后执行 ${confirm}，再照「Splitting into steps」拆步登记。`,
      end: "5. 开完会话或拆完步就结束。",
    },
  },
};

const en: SessionWords = {
  plan: {
    interactive: (p) =>
      `You are the interactive planning session for “${p}”. Follow “Interactive planning” in the dev-workflow skill's \`references/planning.md\`.`,
    organize: (p) =>
      `You are the auto-organize planning session for “${p}”. Follow “Auto-organize” in the dev-workflow skill's \`references/planning.md\`. ${EN_UNATTENDED}`,
    advance: (p, timing) =>
      `You are the auto-advance planning session for “${p}”. Follow “Auto-advance” in the dev-workflow skill's \`references/planning.md\`. Automatic deployment is ${timing ? `on (${timing === "asap" ? "deploy as items finish" : "deploy at the end"})` : "off"}. ${EN_UNATTENDED}`,
  },
  planExtra: "The Owner added the following instructions.",
  dontArchive: "Don't archive your own session.",
  rules: {
    root: "Read CLAUDE.md at the project root first (AGENTS.md if there isn't one) and follow its rules.",
    worktree: "Read CLAUDE.md at the root of this worktree first (AGENTS.md if there isn't one) and follow its rules.",
    sub: (root) =>
      `Read CLAUDE.md at the project root \`${root}\` first (AGENTS.md if there isn't one), then CLAUDE.local.md in the same directory if it exists, and follow their rules.`,
  },
  planAt: (plan) =>
    `The managed plan repo is at \`${plan}\` (\`pg plan path\` shows it too). After editing, run \`pg plan push <paths you changed> …\`, with paths relative to the plan repo or absolute. If \`pg\` says it can't read or write the plan repo and points to the session sandbox, ask to rerun the same command outside the sandbox; if nobody approves, stop and explain.`,
  readFirst: (paths) => `Read before starting: ${paths}`,
  attachments: (flag, slug) =>
    `${flag === "--step" ? "This step or its requirement" : "This requirement"} has attachments: run \`pg attach list ${flag} ${slug}\` for the list, and \`pg attach show <path> --out <file>\` to read one.`,
  here: { root: (branch) => `branch \`${branch}\``, sub: (repo, branch) => `branch \`${branch}\` of repo ${repo}` },
  list: (items) => items.join(", "),
  handover: {
    inWorktree: (here, start, others) =>
      `You're already in this step's worktree (${here}): following “Step session” in the dev-workflow skill, claim it with ${start} and work right here${others ? `; for the other branches, run ${others}` : ""}`,
    outside: (starts, many) =>
      `Take it over following “Step session” in the dev-workflow skill: ${starts}${many ? ", one per branch" : ""}`,
    unknownBranch: (start, show) => `${start} (find the branch with ${show})`,
    branchPlaceholder: "<branch>",
  },
  start: {
    intro: (project, name, step) => `You are the step session for project “${project}”, working on step “${name}” (short name ${step}).`,
    inWorktree: (here, take, others, kept) =>
      `2. You're already in this step's worktree (${here}): following “Step session” in the dev-workflow skill, take it with ${take} and work right here${others ? " (it still opens worktrees for the other repos and prints their paths)" : ""}; when done, merge it into main with \`pg land\`${kept ? EN_KEPT : ""}.`,
    outside: (take) =>
      `2. Following “Step session” in the dev-workflow skill, take this step with ${take}, work in the worktree it opens, and merge it into main with \`pg land\` when done.`,
    end: "3. If it's refused or you can't take it, stop and explain why.",
  },
  takeover: {
    intro: (project, name, step, why) => `You're taking over step “${name}” (short name ${step}) of project “${project}”: ${why}`,
    reassignWhy: "it hit an error and its original session is no longer handling it.",
    reassignRecorded: "Recorded when it failed:",
    resumeWhy: "it was paused and its original session gave up its slot.",
    resumeRecorded: "Reason given when it was paused:",
    orphanWhy: "its original session has ended (archived or exited); the branch and worktree are still there and no one is carrying on.",
    reassignCheck: "first find out what went wrong",
    resumeCheck: "first check where things stand (how far the branch got, whether the reason for pausing still holds)",
    orphanCheck: "first check where things stand (how far the branch got, whether the worktree has uncommitted changes)",
    next: (handover, check, kept) =>
      `2. ${handover}; ${check}, then carry on and merge it into main with \`pg land\` when done${kept ? EN_KEPT : ""}.`,
    end: "3. If you can't take it over, stop and explain why.",
  },
  clarify: {
    intro: (project, title, req) =>
      `You are the planning session for project “${project}”: requirement “${title}” (short name ${req}) isn't clear yet; ask the Owner directly to pin it down.`,
    next: (confirm) =>
      `2. Follow “Questioning” in the dev-workflow skill's \`references/planning.md\` and keep asking until it's clear; ${enConfirm(confirm)}, then split it into steps and register them following “Splitting into steps”.`,
    end: "3. Stop once it's written down.",
  },
  promote: {
    intro: (project, ideas) =>
      ideas.length > 1
        ? `You are the planning session for project “${project}”: the Owner wants to promote ${ideas.length} ideas (IDs ${ideas.join(", ")}) together to one requirement, then pin it down by asking them directly.`
        : `You are the planning session for project “${project}”: the Owner wants to promote an idea (ID ${ideas[0] ?? ""}) to a requirement, then pin it down by asking them directly.`,
    original: "The idea as the Owner wrote it (use it only to pick the short name and title):",
    originals: "The ideas as the Owner wrote them, in the order they were recorded (use them only to pick the short name and title):",
    ideaHead: (id) => `ID ${id}:`,
    add: (add, many) =>
      many
        ? `2. Once you've picked a short name and title, run ${add}. The ideas become one requirement, and pg copies each idea's text into the original requirement in the order they were recorded; don't copy them yourself or use \`--original\`. If the command says any of the ideas no longer exists (deleted or already promoted), stop and explain.`
        : `2. Once you've picked a short name and title, run ${add}. pg copies the original text from the idea; don't copy it yourself or use \`--original\`. If the command says the idea no longer exists (deleted or already promoted), stop and explain.`,
    next: (confirm) =>
      `3. Follow “Questioning” in the dev-workflow skill's \`references/planning.md\` and keep asking until it's clear; ${enConfirm(confirm)}, then split it into steps and register them following “Splitting into steps”.`,
    end: "4. Stop once it's written down.",
    slug: "<short-name>",
    title: "<title>",
  },
  group: {
    intro: (project, count) =>
      `You are the planning session for project “${project}”: the Owner wants the ideas sorted into groups, each group promoted to a requirement, and each requirement pinned down by asking them directly. There were ${count} available ideas at dispatch, listed below in board order:`,
    id: "id",
    propose:
      "2. Check the opening list with `pg idea list` and group only listed ideas that still exist. Ideas already being promoted at dispatch were left out of the opening list. For each group, give a title, its idea IDs and a one-line reason. Ideas that fit nowhere or that you're unsure about can stay ungrouped. Run `pg req add` once the Owner agrees or after you adjust the groups to their feedback.",
    add: (add) =>
      `3. Once they agree, run ${add} once per group, with one \`--from-idea\` per idea in the group. pg copies each idea's text into the original requirement in the order they were recorded; don't copy them yourself or use \`--original\`. If the command says an idea no longer exists, drop it from the group and run it again. Leave ungrouped ideas in the ideas section; don't delete them.`,
    tool: (args) => `\`pg_dispatch\` (arguments ${args})`,
    next: (confirm, open) =>
      `4. Then, one requirement at a time, follow “Questioning” in the dev-workflow skill's \`references/planning.md\` and keep asking until it's clear; ${enConfirm(confirm)}, then split it into steps and register them following “Splitting into steps”. If the Owner wants a requirement clarified in its own session, open one for it with the board tool ${open} and skip it here.`,
    split: (confirm, open) =>
      `4. Once the requirements exist, don't start asking yet. If you created only one, go straight to “Questioning” in the dev-workflow skill's \`references/planning.md\` and keep asking until it's clear; ${enConfirm(confirm)}, then split it into steps and register them following “Splitting into steps”. If you created two or more, list each requirement's title, recommend which to clarify first with a one-sentence reason, and ask the Owner which to clarify first; they can name one, several, all, or none for now. Open the ones they name with the board tool ${open} in one call (one session each, with this session's model and permissions); if they say none for now, open nothing. Then say which ones you opened and that each waits for their answers under Needs you on the board; the rest can be opened later with that row's Clarify on the board or by telling you here. If they come back later and name more, use the same tool. If they insist on doing it here, ask about the ones they name in this session the same way.`,
    end: "5. Stop once they're all written down.",
    splitEnd: "5. Stop once you've said which ones you opened and where they wait; if you asked here, stop once those are written down.",
  },
  promoteCandidate: {
    intro: (project, name, step) =>
      `You are the planning session for project “${project}”: the Owner wants to promote candidate “${name}” (short name ${step}) to a requirement, then pin it down by asking them directly.`,
    read: (show) =>
      `2. Run ${show} to read the candidate's title and body. If the command says the step no longer exists or is no longer a candidate (deleted, moved or already promoted), stop and explain.`,
    add: (add) =>
      `3. Once you've picked a title, run ${add}. Keep the candidate's short name as the requirement's short name (the board uses it to link this session to the new requirement; pick another only if it's taken), and copy the candidate's title and body verbatim as the original text.`,
    remove: (rm) => `4. Once the requirement exists, run ${rm}; the candidate now lives on as this requirement.`,
    next: (confirm) =>
      `5. Follow “Questioning” in the dev-workflow skill's \`references/planning.md\` and keep asking until it's clear; ${enConfirm(confirm, true)}, then split it into steps and register them following “Splitting into steps”.`,
    end: "6. Stop once it's written down.",
    original: "<candidate title and body>",
    why: "Promoted to a requirement",
  },
  detail: {
    introStep: (project, name, step) => `You are the planning session for project “${project}”: step “${name}” (short name ${step}) needs details.`,
    introReq: (project, title, req) =>
      `You are the planning session for project “${project}”: requirement “${title}” (short name ${req}) is confirmed but not yet split into steps.`,
    nextStep: (detail) =>
      `2. Following “Splitting into steps” in the dev-workflow skill's \`references/planning.md\`, flesh out this step (${detail} for the difficulty, types and which hardness questions apply, \`pg step scope\` for the scope, and the plan in the body).`,
    nextReq:
      "2. Following “Splitting into steps” in the dev-workflow skill's `references/planning.md`, split this requirement into steps and register them (`pg step add`).",
    end: "3. Stop once it's written down.",
  },
  resolved: {
    intro: (count) =>
      `This step has ${count === 1 ? "1 item" : `${count} items`} the Owner has already handled that ${count === 1 ? "isn't" : "aren't"} written into the files yet; the Owner's words are below. Follow them, and where they conflict with the step file or requirement page, the Owner's words win. Leave these items for the planning session to clear; don't run \`pg inbox rm\`.`,
    head: (id, ask, at) => `[${id}] ${ask ? "responded" : "done"}${at ? ` ${at}` : ""}`,
    prompt: "Item:",
    response: "Response:",
    note: "Note:",
    noNote: "Done, no note",
  },
  digest: {
    intro: (project, count) =>
      `You are the planning session for project “${project}”: ${count === 1 ? "1 item" : `${count} items`} the Owner has already handled ${count === 1 ? "is" : "are"} waiting to be digested.`,
    skip: (slugs) => `${slugs.length === 1 ? "1 more item is" : `${slugs.length} more items are`} being discussed in ${slugs.length === 1 ? "its own session" : "their own sessions"}; skip ${slugs.length === 1 ? "it" : "them"} this time: ${slugs.join(", ")}.`,
    list: "2. Run `pg inbox list --resolved` to see every item to digest and its revision; `pg inbox show <slug>` prints one in full. Write each response or note into the requirement page or step file it points to (items that point nowhere go where they belong); if the Owner's words leave a branch undecided, ask the Owner directly until it's clear, then write it down.",
    clear: "3. Clear each item once it's written: `pg inbox rm <slug> --rev <revision>`. A refusal means the item changed after you read it; read it again and redo it. Don't respond to, edit or reopen items on the Owner's behalf.",
    end: "4. Stop once every item is cleared.",
  },
  discuss: {
    intro: (project, slug, which) => {
      const what = which === "ask" ? "an item in Needs Response" : which === "todo" ? "an item in Your To-Do" : "an item the Owner has handled that is waiting to be digested";
      const goal = which === "todo" ? "First make clear what to do and how" : "Settle the details, then write them straight into the plan";
      return `You are the discuss session for project “${project}”: the Owner clicked Discuss to talk through ${what} (slug ${slug}) with you. ${goal}.`;
    },
    draft: "The Owner switched over from a dialog with an unsubmitted draft, quoted below. It is only the Owner's first thoughts, not a final answer; use it as a reference:",
    read: (show, rev) =>
      `2. First run ${show} for the item's full text, linked requirement and steps, current state and revision (${rev} when dispatched), and note the revision you read; then read the requirement page or step file it points to.`,
    talk: "3. Discuss it with the Owner until it's clear; use a question card (pg_ask) when there are options or several questions. Change only the plan (requirement pages, step files, inbox): don't change product code or take steps.",
    close: (which, slug) => {
      const why = `\`pg inbox rm ${slug} --why "<summary of the conclusion>"\``;
      const rev = `\`pg inbox rm ${slug} --rev <revision you read>\``;
      const moved = `If it's refused with “Removing a resolved item requires --rev”, the Owner has handled it on the board: run \`pg inbox show ${slug}\` again, check with the Owner, then use ${rev}.`;
      if (which === "ask")
        return `4. Once settled, write the conclusion into the requirement page or step file it points to (adjust the scope or approach of steps not yet started, or register new steps, if needed), run \`pg plan push\` with the file paths, then clear it directly with ${why}; don't route it through To Digest. ${moved} If the Owner decides to leave it open, keep the item as it is.`;
      if (which === "todo")
        return `4. Explain first what to do and how. Never clear this to-do unless the Owner explicitly says it's done or agrees to change the approach and cancel it. If the Owner only wanted it explained and will do it later: with the Owner's agreement, add the steps you worked out to \`inbox/${slug}.md\` and run \`pg plan push inbox/${slug}.md\`; the to-do stays. If the Owner confirms it's done or agrees to cancel it: write the conclusion into the requirement page or step file it points to, then run ${why}, which releases the steps it blocks. ${moved}`;
      return `4. Discuss it against the original question and the Owner's submitted response or note. Once settled, write it into the requirement page or step file it points to (adjust steps not yet started, or register new steps, if needed), run \`pg plan push\` with the file paths, then ${rev}. A refusal means the Owner changed or reopened it on the board after you read it: run \`pg inbox show ${slug}\` again, check with the Owner, then redo it. If the Owner decides to leave it open, keep the item as it is.`;
    },
    end: "5. Stop once it's written down, or when the Owner says to leave it for now.",
  },
  sync: {
    intro: (project) =>
      `You are the planning session for project “${project}”: plan sync hit a conflict (this machine and the remote changed the same place); merge both sides into one version.`,
    files: (files) => `Conflicting files: ${files.join(", ")}`,
    recorded: "Recorded during sync:",
    next: "2. Run `pg plan status` to see the conflicting files and what the remote said. In the plan repo (`pg plan path`), note this machine's commit with `git rev-parse HEAD`, then take the remote version with `pg plan pull --use-remote` (this machine's version is backed up at `refs/pg/backup/<that commit>`). Compare against the backup and re-apply this machine's changes one by one, keeping the content from both sides; when done, run `pg plan push` with the file paths. If you need the Owner's decision, register the question with `pg inbox add <slug> --kind ask`. Record responses or notes verbatim with `pg inbox respond` or `pg inbox done`. Make changes to `inbox/resolved/` through these commands.",
    end: "3. Stop once it's pushed.",
  },
  deploy: {
    intro: (project) => `You are the deploy session for project “${project}”.`,
    next: "2. Following “Deploy session” in the dev-workflow skill's `references/deploy.md`, deploy everything merged into main that isn't deployed yet.",
    end: "3. When done, report what was deployed as printed by `pg deploy`, then stop.",
  },
  health: {
    intro: (project) => `Set up test health for project “${project}”; touch only this project.`,
    next: "2. Follow “Setting up test health” in the projectgarden-rules skill's `references/code-health.md`: read how the project runs its tests, register a small fix and take it, then in its worktree write out each test suite with `pg health init`, run `pg health run --sample` until three runs count, and run `pg health init --finish` to set baselines and budgets from the current numbers, stopping at warn; merge it into main. Don't switch any item to block (don't run `--level block`, don't add `--levels default`); that's for a person to click on the settings page.",
    end: "3. Report which items you turned on, each budget, how far the current numbers are from budget, and which items measure steadily enough to switch to block, then stop.",
  },
  initialCommit: {
    intro: (project) => `Help prepare the initial Git commit in the root of project “${project}”.`,
    next: "2. Review `.gitignore`, the staging area and untracked files. Show the Owner the proposed ignore rules, file paths for the commit, and any sensitive or large files to exclude. Wait for the Owner to review and approve the list. Then update the ignore rules, stage the approved files individually, verify the staging area and commit locally.",
  },
  configure: {
    intro: (project) => `Set up the deploy method for project “${project}”.`,
    next: "2. Configure it following “Setting the deploy method” in the dev-workflow skill's `references/deploy.md` (`pg deploy mode show` shows the current one); where you find nothing to go on, ask the Owner directly.",
    scope: "   Also settle where deployments are recorded: `pg deploy mode set … --local` when only this machine deploys (recorded on this machine only), `--shared` when several machines deploy (pushed for all to read; a first setting without either is shared).",
    end: "3. Stop once it's configured.",
  },
  configureRelease: {
    intro: (project) => `Set up the release method for project “${project}”.`,
    next: "2. Configure it following “Setting the release method” in the dev-workflow skill's `references/release.md` (`pg release mode show` shows the current one; change it with `pg release mode set`, `pg release target set` or `pg release target rm`); where you find nothing to go on, ask the Owner directly. Only configure; don't publish any version. Auto-advance never publishes.",
    end: "3. Report each repo's release method, targets and evidence, then stop.",
  },
  release: {
    intro: (project, mode) => `You are the release session for project “${project}”; its release method is ${mode === "auto" ? "automatic" : "manual"}.`,
    next: {
      manual: "2. Follow “Manual release session” in the dev-workflow skill's `references/release.md`, starting with `pg release status`.",
      auto: "2. Follow “Automatic release session” in the dev-workflow skill's `references/release.md`, starting with `pg release --dry-run`.",
    },
    end: "3. Report the version released for each target, the tags pushed and any to-dos left for the Owner, then stop.",
  },
  review: {
    intro: (project) => `You are the review session for project “${project}”: go through the project with the fixed checklist.`,
    next: "2. Follow “Review (on demand, fixed order)” in the projectgarden-rules skill: run `pg review` first, then work through the checklist in `references/reconciliation-and-review.md` “Review” item by item. Its last item, `pg review --mark`, records this review; the date beside the board's Review button comes from it.",
    end: "3. Report what each checklist item came to and what's left for the Owner to decide, then stop.",
  },
  triage: {
    intro: (project, pending, decision) => {
      const head = `You are the planning session for project “${project}”:`;
      const needs = pending === 1 ? "1 candidate needs" : `${pending} candidates need`;
      if (!decision) return `${head} ${needs} triage; triage ${pending === 1 ? "it" : "them one by one"}.`;
      const one = decision === 1;
      if (!pending)
        return `${head} ${one ? "1 candidate is" : `${decision} candidates are`} in Needs decision; re-triage ${one ? "it" : "them"} against the latest main and current rules.`;
      return `${head} ${needs} triage and ${decision} ${one ? "is" : "are"} in Needs decision; triage the former one by one, then re-check the latter against the latest main and current rules.`;
    },
    skip: (names) =>
      `Another ${names.length === 1 ? "1 candidate in Needs decision is being promoted; skip it" : `${names.length} candidates in Needs decision are being promoted; skip them`}: ${names.map((n) => `“${n}”`).join(", ")}.`,
    next: "2. Follow “Triaging candidates” under “Candidate triage rules” in the projectgarden-rules skill's `references/reconciliation-and-review.md`: list candidates with `pg step list --candidate` (those without a triage record are in Needs triage, those with one are in Needs decision). Go through every candidate in Needs triage and re-check those in Needs decision against the latest main and current rules, skipping candidates being promoted; check each from top to bottom against that table and act on the first row that matches.",
    act: "3. Carry out the first three outcomes (delete, merge into a requirement, move to small fix) directly without asking first, and delete every candidate you judge should go. Only for candidates that cross a red line, use `pg step triage` to record or update a suggestion (`promote` or `fix`, never `delete`) and a one-line reason naming the red line, leaving them for the Owner to decide under Needs decision on the board.",
    end: "4. Finish with a per-candidate summary listing each candidate's title, outcome and reason, then stop.",
  },

  extra:
    "The Owner wrote extra instructions when dispatching this session; their words are below and count as the Owner's words. Where they conflict with the step file, they win. Register new requests beyond this session's scope as new requirements per “When the Owner asks for something” in the dev-workflow skill. Write anything that changes the approach into the plan as usual.",
  auto: {
    promote: (project, ideas) =>
      `You are the auto-promote planning session for project “${project}”: the Owner checked Auto-promote in the dispatch dialog to promote ${ideas.length > 1 ? `${ideas.length} ideas (IDs ${ideas.join(", ")}) together to one requirement` : `an idea (ID ${ideas[0] ?? ""}) to a requirement`} without being asked; you decide the options, write the requirement and split it into steps yourself.`,
    candidate: (project, name, step) =>
      `You are the auto-promote planning session for project “${project}”: the Owner checked Auto-promote in the dispatch dialog to promote candidate “${name}” (short name ${step}) to a requirement without being asked; you decide the options, write the requirement and split it into steps yourself.`,
    clarify: (project, title, req, viaGroup) =>
      `You are the auto-clarify planning session for project “${project}”: requirement “${title}” (short name ${req}) isn't clear yet. ${viaGroup ? "The Owner checked Auto-promote in the Group & Promote dispatch dialog, and the Group & Promote session opened this session" : "The Owner checked Auto-clarify in the dispatch dialog"}, so don't ask them; you decide the options, write the requirement and split it into steps yourself.`,
    decide: (n, confirm) =>
      `${n}. Follow “Auto promotion” in the dev-workflow skill's \`references/planning.md\`: don't ask the Owner or wait for replies, and decide every question yourself. Once the requirement page is filled in, run ${confirm}, then split it into steps and register them following “Splitting into steps”.`,
    renamed: " (with the other short name if you picked one)",
    end: (n) => `${n}. Stop once the steps are registered.`,
    group: {
      intro: (project, count) =>
        `You are the auto Group & Promote planning session for project “${project}”: the Owner checked Auto-promote in the dispatch dialog to sort the ideas into groups and promote each group to a requirement without being asked; you decide the groups and options, write the requirements and split them into steps yourself. There were ${count} available ideas at dispatch, listed below in board order:`,
      propose:
        "2. Follow “Auto Group & Promote” under “Auto promotion” in the dev-workflow skill's `references/planning.md`. Check the opening list with `pg idea list` and group only listed ideas that still exist; ideas already being promoted at dispatch were left out, and ideas not on the list aren't part of this grouping. Group them yourself without waiting for the Owner to agree, placing every listed idea into a group (a standalone idea is its own group).",
      add: (add) =>
        `3. Run ${add} once per group, with one \`--from-idea\` per idea in the group. pg copies each idea's text into the original requirement in the order they were recorded; don't copy them yourself or use \`--original\`. If the command says an idea no longer exists, drop it from the group and run it again.`,
      next: (confirm, open) =>
        `4. If you created two or more requirements, open an auto-clarification session for each with the board tool ${open} in one call (one session each, with this session's model and permissions), say which ones opened and which didn't and why, then stop. If you created only one, continue in this session following “Auto promotion” without asking the Owner or waiting for replies; once the requirement page is filled in, run ${confirm}, then split it into steps and register them following “Splitting into steps”.`,
      end: "5. Stop once the sessions are open or the steps are registered.",
    },
  },
};

export const SESSION_WORDS: Record<ProjectLang, SessionWords> = { zh, en };

/** 设置页上放宽测试健康（降档、关总开关、调大预算）时替人带的 --why，按项目语言。 */
export const HEALTH_WHY: Record<ProjectLang, string> = {
  zh: "设置页上改的",
  en: "Changed on the settings page",
};

/** 改项目语言时 pg plan push 带的 --why（按改成的语言）。 */
export const LANGUAGE_PUSH_WHY: Record<ProjectLang, string> = {
  zh: "设置页上改的项目语言",
  en: "Project language changed in settings",
};
