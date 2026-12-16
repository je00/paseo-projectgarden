// 界面和服务端之间的约定。字段照 spec/README.md「分组」和「项目页四层」（pg groups --layers、pg step-data 的输出），这里只收界面要用的。
import { defineRpc, defineSettings } from "@getpaseo/plugin";
import { z } from "zod";
import { problemSchema } from "./problem";
import { attachmentSchema } from "./attachments";
import { pgLangSchema } from "./settings";
import { cachedSchema, type Cell, choicesOf, type Offered, offeredSchema, PARENT_ROW, SESSION_CELLS } from "./models";
import { questionCardSchema, questionReplySchema } from "./questions";
import { planSyncSchema } from "./sync";

/** 模型表里的一格：哪家、Paseo 的完整模型名（claude-opus-5-5 这类）、思考强度。 */
const modelPickSchema = z.object({
  provider: z.string(),
  model: z.string(),
  effort: z.string().nullable().optional(),
});
export type ModelPick = z.infer<typeof modelPickSchema>;

const branchSchema = z.object({ repo: z.string(), branch: z.string() });

const inboxSlug = z.string().max(40).regex(/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/);
const inboxRevision = z.string().regex(/^[0-9a-f]{12}$/);

/** 想法编号由 pg idea add 给出，同秒登记的后续想法带数字后缀。 */
export const ideaId = z.string().regex(/^i\d{8}-\d{6}(-\d+)?$/);

const inboxItemSchema = z.object({
  id: inboxSlug,
  kind: z.enum(["ask", "todo"]),
  blocks: z.array(inboxSlug),
  refs: z.array(z.object({ req: z.string().nullable(), step: z.string().nullable(), name: z.string() })),
  created: z.string(),
  rev: inboxRevision,
  prompt: z.string(),
  response: z.string().nullable(),
  resolved_at: z.number().int().nullable(),
  /**
   * 提问卡（pg inbox add --questions）和结构化的答复；文字版、旧版 pg 没有是 null，界面把 prompt 摆成一题开放卡。
   * 认不得也当 null：整包校验（server/board.ts）不因一件事读不了整板白屏，那一件退成文字版。
   */
  questions: questionCardSchema.nullable().default(null).catch(null),
  answers: questionReplySchema.nullable().default(null).catch(null),
});
export type InboxItem = z.infer<typeof inboxItemSchema>;

/** 行上、卡上的按钮。回话带会话名和会话号，重派带没合的分支，开工带模型表的建议。 */
const actionSchema = z.object({
  /** start、resume、detail、clarify、reply、inbox-respond、inbox-done、reassign、stopped-unmerged、deploy、configure。 */
  id: z.string(),
  inbox: inboxSlug.optional(),
  rev: inboxRevision.optional(),
  step: z.string().optional(),
  req: z.string().optional(),
  session: z.string().nullable().optional(),
  session_id: z.string().optional(),
  /** 实时等批的子会话消失时，回到这条工作会话。 */
  session_parent_id: z.string().optional(),
  mode: z.string().optional(),
  model: modelPickSchema.nullable().optional(),
  branches: z.array(branchSchema).optional(),
  /** 接手的现场：paused 是主动暂停让出了位子，orphan 是原会话已结束（归档或退出）、分支和工作副本还在；旧版 pg 没给、认不出的当没有。 */
  resume_kind: z.enum(["paused", "orphan"]).optional().catch(undefined),
});
export type Action = z.infer<typeof actionSchema>;

/**
 * 一个受影响的发布目标：repo、target 是哪个仓库的哪个目标，primary 是主目标；tag、version、at（Unix 秒）是盖住它的
 * 头一个正式版本，还没发的都是 null。version 已归一（如 v1.2）。
 */
const releaseSchema = z.object({
  repo: z.string(),
  target: z.string(),
  primary: z.boolean().default(false),
  tag: z.string().nullable(),
  version: z.string().nullable(),
  at: z.number().nullable(),
});
export type Release = z.infer<typeof releaseSchema>;

/**
 * 需求行、落地行带的版本：releases 按仓库先后列全，version 是胶囊上那一个（主目标优先），released_on 是发完那天。
 * 旧版 pg 没给、界面自己合成的行都没有，用时当空的（client/release.ts）。
 */
const versionFields = {
  releases: z.array(releaseSchema).optional(),
  version: z.string().nullable().optional(),
  released_on: z.string().nullable().optional(),
};

/** pg 给行的时间轴段，从上到下（想法段不是行，界面另加）。 */
export const ROW_STAGES = ["promote", "develop", "deploy", "release", "deliver"] as const;
export type RowStage = (typeof ROW_STAGES)[number];

/** 规划会话停在提问卡上（client/overlay.ts 从会话元数据 pg.ask 叠上，pg 不给）：会话编号、这一轮的题数和标题、会话名。 */
const askSchema = z.object({ agent: z.string(), count: z.number(), title: z.string(), session: z.string().nullable() });
export type Ask = z.infer<typeof askSchema>;

/** 「项目」层的一行：一条需求、一个项目的零碎修补，或按项目算的部署、配置。 */
const rowSchema = z.object({
  /**
   * 项目时间轴段由 pg 推。立项有待澄清的需求，也有已敲定的零步需求。项目配置行是 null。实时叠加只在一处改段：
   * 规划会话这一轮在拆的需求挪回立项（client/overlay.ts）。
   */
  stage: z.enum(ROW_STAGES).nullable(),
  /** 这一行的状态（ROW_STATUS_CODES）；waiting 时看 action.id 是等你做什么，running 时 running_step 是在做的步。 */
  status_code: z.string(),
  running_step: z.object({ step: z.string(), name: z.string() }).nullable().optional(),
  action: actionSchema.nullable(),
  project: z.string(),
  kind: z.enum(["requirement", "fix", "deploy", "configure"]),
  req: z.string().optional(),
  /** 需求的标题；零碎修补没有（界面写「零碎修补」），部署、配置是项目名。 */
  title: z.string().optional(),
  completed: z.string().optional(),
  nonurgent_items: z.array(inboxItemSchema).optional(),
  /** 这一行等你的事（照总览 waiting 的先后），只用 code 和 action：实时叠加层收掉过期的回话、重派用；旧版 pg 没给当空的。 */
  waiting: z.array(z.object({ code: z.string(), action: actionSchema.nullable() })).default([]),
  /**
   * 「部署」段顶上入口卡「部署中」：在跑的 Paseo 部署会话的会话号（命令行在部署时没有）。
   * 需求行「细化中」：在拆它的规划会话的会话号（pg 不给，实时叠加层填）。
   */
  session_id: z.string().nullable().optional(),
  /** 这条需求的规划会话有待答的提问卡（实时叠加层填）：行写成单行「待答 N 题 + 会话名」和「回话」。 */
  ask: askSchema.optional(),
  ...versionFields,
});
export type Row = z.infer<typeof rowSchema>;

export const ROW_STATUS_CODES = [
  "waiting",
  "running",
  "ready",
  "ready-to-resume",
  "session-idle",
  "paused",
  "needs-details",
  /** 只由实时叠加层写（规划会话这一轮在拆的需求），pg 不给。 */
  "detailing",
  /** 只由实时叠加层写（澄清会话在跑、没停在提问卡和待批准上的未敲定需求），pg 不给。 */
  "clarifying",
  "merged",
  /** 发布段：已部署、等发版本。 */
  "deployed",
  "completed",
  "deploying",
] as const;

const stepRefSchema = z.object({ step: z.string(), name: z.string(), req: z.string().nullable() });
export type StepRef = z.infer<typeof stepRefSchema>;

const progressSchema = z.object({ total: z.number(), done: z.number() });

const overviewProjectSchema = z.object({
  id: z.string(),
  name: z.string(),
  error: z.string().optional(),
  daily_completed: z.array(z.number()).optional(),
  last_completed: z.string().nullable().optional(),
  running_steps: z.array(stepRefSchema).optional(),
  running_count: z.number().optional(),
  waiting_count: z.number().optional(),
  requirements_count: z.number().optional(),
  progress: progressSchema.extend({ open_requirements: z.number() }).optional(),
  /** 项目正在部署（部署会话在跑或有仓库持部署锁）；旧版 pg 没给当否。 */
  deploying: z.boolean().default(false),
  zero_commit: z.boolean().default(false),
});
export type OverviewProject = z.infer<typeof overviewProjectSchema>;

/** 一件等你的事：部署、配置按项目，澄清按需求，去办挡着几步，回话、重派按步。 */
const waitingSchema = z.object({
  project: z.string(),
  req: z.string().nullable(),
  step: z.string().nullable(),
  /** 等你做什么，等于 action.id。 */
  code: z.string(),
  action: actionSchema.nullable(),
  /** 用户内容原文：澄清是追问段，回话是会话说的话（没有是空），去办是事项，重派是会话报的错（可空）；部署、配置没有。 */
  detail: z.string().nullable().default(null),
  /** 重派的原因：merge-failed、session-error。 */
  reasons: z.array(z.string()).default([]),
  /** 停了没合并：最近活动的 Unix 秒、已停秒数、会话名和可打开的 Paseo 会话。 */
  stopped: z.object({
    at: z.number(),
    seconds: z.number(),
    session: z.string().nullable(),
    session_id: z.string().nullable(),
  }).optional(),
  blocking_steps: z.array(stepRefSchema),
  /** 规划会话停在提问卡上的「等你回话」（实时叠加层加的，code 是 reply）。 */
  ask: askSchema.optional(),
  /** 等你答复（inbox-respond）的提问卡；文字版、旧版 pg、认不得的是 null（同 InboxItem.questions）。 */
  questions: questionCardSchema.nullable().default(null).catch(null),
});
export type Waiting = z.infer<typeof waitingSchema>;

/** 范围里的一项：仓库里的路径，或一台机器。 */
const scopeItemSchema = z.union([z.object({ repo: z.string(), path: z.string() }), z.object({ machine: z.string() })]);
export type ScopeItem = z.infer<typeof scopeItemSchema>;

/**
 * 领不了的一条原因（pg next 的 why，代号闭集见 spec/README.md）：after、unscoped、overlap 的 step、name、req 指向挡着它的步，
 * overlap 的 scope_items 是重叠的全部范围；full 的 used、limit 是并行上限占了几个、一共几个；details 的 missing 是缺的几样
 * （scope、difficulty、types）；clarify 的 req、name 是挂的需求；bad-scope 没有参数。
 */
const blockerSchema = z.object({
  code: z.string(),
  step: z.string().optional(),
  name: z.string().nullable().optional(),
  req: z.string().nullable().optional(),
  scope_items: z.array(scopeItemSchema).default([]),
  used: z.number().optional(),
  limit: z.number().optional(),
  missing: z.array(z.string()).default([]),
});
export type Blocker = z.infer<typeof blockerSchema>;

/**
 * pg 对上的一个会话：id 是来源的原生编号（source 为 paseo 时就是 Paseo 的会话号），
 * status 是 pg 轮询时的状态（busy、wait、idle、error、closed；需求的记录在 pg 读不到 Paseo 快照时是 unknown），
 * match 是怎么对上的（binding、worktree、name 或需求的 record），at 是需求的记录里这个会话最近一次写这条需求的时刻（Unix 秒，别的是 null）。
 * created 表示这个会话建了需求，created_only 表示它还没有改过需求或写过它的步。
 */
const sessionLinkSchema = z.object({
  id: z.string(),
  source: z.string(),
  provider: z.string().nullable().default(null),
  name: z.string().nullable().default(null),
  status: z.string(),
  match: z.string(),
  at: z.number().nullable().default(null),
  runtime_busy: z.boolean().optional(),
  created: z.boolean().optional(),
  created_only: z.boolean().optional(),
});
export type SessionLink = z.infer<typeof sessionLinkSchema>;

/** 需求层一步一行。 */
const stepRowSchema = z.object({
  step: z.string(),
  name: z.string(),
  req: z.string().nullable(),
  state: z.string(),
  mark: z.string().nullable(),
  running: z.boolean(),
  no_deploy: z.boolean(),
  /** 这一步不用发布（项目不发布、没碰到任何发布目标）；旧版 pg 没给当不发布。 */
  no_release: z.boolean().default(true),
  /** 已合并（或已部署）的步在等哪一段：deploy、release，别的是 null；旧版 pg 没给当 null。 */
  awaiting: z.enum(["deploy", "release"]).nullable().catch(null).default(null),
  /** 这一步碰到的发布目标和盖住它的版本；旧版 pg 没给当空的。 */
  releases: z.array(releaseSchema).default([]),
  completed_on: z.string().nullable(),
  /** 领不了的第一条原因；领得了、不是待开工或已暂停是 null。 */
  blocked: blockerSchema.nullable().default(null),
  /** 待开工、没会话占着的已暂停步此刻领不了的全部原因代号（after、overlap、unscoped、bad-scope、full，去重、照队列先后）；旧版 pg 没给当空的。 */
  blocker_codes: z.array(z.string()).default([]),
  /** 还没合进主干的前置步，按 after 写的先后；旧版 pg 没给当空的。 */
  waiting_after: z.array(stepRefSchema).default([]),
  /** 待细化步：范围里写了它的步文件、还没合进主干的步，由它们负责细化，按短名排；旧版 pg 没给当空的。 */
  detailed_by: z.array(stepRefSchema).default([]),
  /** 待开工步：范围跟它重叠、挡着它的已开工步，按 why 里 overlap 的先后；旧版 pg 没给当空的。 */
  overlapping_steps: z.array(stepRefSchema).default([]),
  /** 难度、类型（头一个是主类型）、中了哪几个困难判定项（全否是空的，没登记是 null）；旧版 pg 没给当没登记。 */
  difficulty: z.enum(["easy", "medium", "hard"]).nullable().default(null),
  types: z.array(z.string()).default([]),
  hits: z.array(z.number()).nullable().default(null),
  /** 已暂停的步：开着的分支里最新一条本机暂停记录的原因原文和时刻（Unix 秒）；没有记录、旧版 pg 没给当 null。 */
  paused_reason: z.string().nullable().default(null),
  paused_at: z.number().nullable().default(null),
  /** 对上这一步的会话（含已合并、已收口的步还没归档的），按 match 的先后；旧版 pg 没给当空的。 */
  sessions: z.array(sessionLinkSchema).default([]),
  /** 已开工、本机还有工作副本或记着会话名、分支没合的步（占着一个并行位子）；旧版 pg 没给当否。 */
  claimed: z.boolean().default(false),
  /**
   * 这一步此刻能做的动作（pg 唯一算的那份）：start 开工、resume 接手（带 branches、resume_kind）、detail 细化，别的都是 null
   * （含会话空闲、有会话在跑）。看板经实时叠加层（client/overlay.ts）收过再用；旧版 pg 没给当 null。
   */
  action: actionSchema.nullable().default(null),
  resolved: z.array(inboxSlug),
  /** 这一步名下的正式附件（计划仓 assets/steps/<短名>/）；没有、旧版 pg 没给当空的。 */
  attachments: z.array(attachmentSchema).default([]),
});
export type StepRow = z.infer<typeof stepRowSchema>;

/** 步的详情里的前置步、后续步：带状态，画小方块用（含收进 done/ 的步）。 */
const stepLinkSchema = stepRefSchema.extend({ state: z.string(), no_deploy: z.boolean(), no_release: z.boolean().default(true) });
export type StepLink = z.infer<typeof stepLinkSchema>;

const sectionSchema = z.object({
  title: z.string(),
  text: z.string(),
  section_id: z.enum(["original", "goal", "non_goals", "acceptance", "approach", "references", "boundaries"]).nullable().optional(),
});

const requirementSchema = z.object({
  req: z.string(),
  title: z.string(),
  state: z.string(),
  progress: progressSchema,
  sections: z.array(sectionSchema),
  steps: z.array(stepRowSchema),
  resolved: z.array(inboxSlug),
  sessions: z.array(sessionLinkSchema).default([]),
  /** 立项所用想法的编号，按记录先后。 */
  from_idea: z.array(ideaId).default([]),
  /** 自动立项、自动澄清敲定的（需求页 confirmed_with 是 auto）：看板带「AI 拟定」；旧版 pg 没给当 false。 */
  auto: z.boolean().default(false),
  /** 需求名下的正式附件（计划仓 assets/requirements/<短名>/）；没有时 pg 不给（旧版 pg 也没有），用时当空的。 */
  attachments: z.array(attachmentSchema).optional(),
  ...versionFields,
});
export type Requirement = z.infer<typeof requirementSchema>;

const stepListSchema = z.object({ count: z.number(), steps: z.array(stepRowSchema) });

const inboxListSchema = z.object({
  count: z.number(),
  items: z.array(inboxItemSchema),
});

/** 项目负责人记的想法，正文可分行。created_at 是 Unix 秒。 */
const ideaSchema = z.object({ id: ideaId, text: z.string(), created_at: z.number() });
export type Idea = z.infer<typeof ideaSchema>;

/** 编号里同秒登记的序号（没带算 1）：-10 排在 -9 之后。 */
function ideaSeq(id: string): number {
  return Number(/^i\d{8}-\d{6}-(\d+)$/.exec(id)?.[1] ?? 1);
}

/** 几条想法按记录先后排（先记的在前，跟 pg 的 idea_registration 一样：登记时刻，再同秒序号）；不改原数组。 */
export function byRecord<I extends Pick<Idea, "id" | "created_at">>(ideas: readonly I[]): I[] {
  return [...ideas].sort((a, b) => a.created_at - b.created_at || a.id.slice(0, 16).localeCompare(b.id.slice(0, 16)) || ideaSeq(a.id) - ideaSeq(b.id));
}

/** 立项会话的标签 pg.idea：几条想法的编号用逗号连起来（标签值只能是字符串，编号里没有逗号）。 */
export function ideaLabel(ids: readonly string[]): string {
  return ids.join(",");
}

/** 标签 pg.idea 拆回编号；没有这个标签是空的。 */
export function labelIdeas(label: string | undefined): string[] {
  return label ? label.split(",").filter(Boolean) : [];
}

/**
 * 候选的分流记录（pg step triage 记的）：哪天、建议立项（promote）还是修补（fix）、一句理由。delete 是旧规则下记的，
 * 照样读、照样画，下次重新分流时会话直接删掉或改写。
 */
export const TRIAGE_SUGGESTIONS = ["promote", "fix", "delete"] as const;
export type TriageSuggestion = (typeof TRIAGE_SUGGESTIONS)[number];
const triageSchema = z.object({ on: z.string(), suggestion: z.enum(TRIAGE_SUGGESTIONS), reason: z.string() });
export type Triage = z.infer<typeof triageSchema>;

/** 候选的一行：步的一行加分流记录（待分流的是 null）。 */
const candidateRowSchema = stepRowSchema.extend({ triage: triageSchema.nullable().catch(null).default(null) });
export type CandidateRow = z.infer<typeof candidateRowSchema>;

/**
 * 步骤依赖图里的一步（pg graph --json 的 nodes[]）：state、mark、blocker_codes 跟 StepRow 一个意思；零碎修补和候选的 req 是 null；
 * startable 是此刻排在「可开工」里、没有阻塞；成环（含环下游）的步 wave 是 null。
 */
const graphNodeSchema = z.object({
  step: z.string(),
  name: z.string(),
  req: z.string().nullable(),
  req_confirmed: z.boolean(),
  state: z.string(),
  mark: z.string().nullable(),
  startable: z.boolean(),
  blocker_codes: z.array(z.string()).default([]),
  wave: z.number().nullable(),
});
export type GraphNode = z.infer<typeof graphNodeSchema>;

/**
 * 一个项目的步骤依赖图，跟 pg graph --json 同一个函数算的（spec/README.md「Step Dependency Graph」）：独立步骤、按前置分的波次、
 * 成环的步、传递约简后的硬依赖边（from 是前置）、两两范围重叠（same_wave 同波互斥、live_blocking 正挡着此刻可派的步）。
 * 界面照着画，不自己重算波次、独立与否、重叠。
 */
export const graphSchema = z.object({
  seats: z.object({ used: z.number(), limit: z.number() }),
  requirements: z.array(z.object({ req: z.string(), title: z.string(), confirmed: z.boolean() })),
  independent: z.array(z.string()),
  waves: z.array(z.object({ wave: z.number(), steps: z.array(z.string()) })),
  cycle: z.array(z.string()).default([]),
  nodes: z.array(graphNodeSchema),
  edges: z.array(z.object({ from: z.string(), to: z.string(), kind: z.string() })),
  overlaps: z.array(
    z.object({
      steps: z.tuple([z.string(), z.string()]),
      same_wave: z.boolean(),
      live_blocking: z.boolean(),
      items: z.array(scopeItemSchema),
    }),
  ),
});
export type Graph = z.infer<typeof graphSchema>;
export type GraphEdge = Graph["edges"][number];
export type GraphOverlap = Graph["overlaps"][number];

/**
 * pg 算好的待部署清单：只收整步已合并、要部署的步（不部署的项目、多仓只合了部分分支的给空）。total 是步数；
 * outside 是不在部署段的组里的步数，outside_stages 是这些组的段（按时间轴先后）；groups 照计划先后一条需求一组，
 * 零碎修补一组排最后（req、title 是 null），stage 是这一组的行在时间轴上的段，步按短名排。
 */
const deployListSchema = z.object({
  total: z.number(),
  outside: z.number(),
  outside_stages: z.array(z.enum(ROW_STAGES)),
  groups: z.array(
    z.object({
      req: z.string().nullable(),
      title: z.string().nullable(),
      stage: z.enum(ROW_STAGES),
      /** 待发布清单里每步带它碰到的发布目标（targets），待部署清单没有。 */
      steps: z.array(stepRefSchema.extend({ targets: z.array(releaseSchema).optional() })),
    }),
  ),
});
export type DeployList = z.infer<typeof deployListSchema>;
const EMPTY_LIST: DeployList = { total: 0, outside: 0, outside_stages: [], groups: [] };

const projectDetailSchema = z.object({
  id: z.string(),
  no_deploy: z.boolean(),
  /** 仅每个需部署的仓库均配置自动部署时为真。旧版 pg 没给则不可自动部署。 */
  deploy_auto: z.boolean().optional(),
  /** 项目不发布（没配发布方式）；旧版 pg 没给当不发布。 */
  no_release: z.boolean().default(true),
  /** 每个要发布的仓库都配了自动发布；只给看，自动推进从不发布。旧版 pg 没给当否。 */
  release_auto: z.boolean().default(false),
  unavailable_agents: z.array(z.string()),
  requirements: z.array(requirementSchema),
  fixes: stepListSchema,
  /** 会话登记的候选步（state 是 candidate）；旧版 pg 没给当空的。 */
  candidates: stepListSchema.default({ count: 0, steps: [] }),
  /**
   * 候选分两组：待分流（还没被分流会话过一遍，triage 是 null）、待决策（分流会话判断不了、留给你定的，带建议和理由）；
   * 照候选清单的先后。旧版 pg 没给当都空。
   */
  candidate_triage: z
    .object({ needs_triage: z.array(candidateRowSchema), needs_decision: z.array(candidateRowSchema) })
    .default({ needs_triage: [], needs_decision: [] }),
  /** 项目负责人记的想法，新记的在前（跟 pg idea list 一个顺序）；旧版 pg 没给当空的。 */
  ideas: z.object({ count: z.number(), items: z.array(ideaSchema) }).default({ count: 0, items: [] }),
  nonurgent: inboxListSchema,
  resolved: inboxListSchema,
  /** 按部署会话名对上的会话（含空闲的）；旧版 pg 没给当空的。 */
  deploy_sessions: z.array(sessionLinkSchema).default([]),
  /** 待部署清单（看板各处只读这一份，经 client/sections.ts deployListIn）；旧版 pg 没给当全空。 */
  deploy_list: deployListSchema.default(EMPTY_LIST),
  /** 待发布清单（「发布」段顶上的入口卡照它画，跟待部署清单同一个样子，步带 targets）；不进「等你处理」。旧版 pg 没给当全空。 */
  release_list: deployListSchema.default(EMPTY_LIST),
  /** 并行步骤上限：占了几个、本机生效的上限（跟 pg limit show 的 used、effective 一个数）；旧版 pg 没给。 */
  seats: z.object({ used: z.number(), limit: z.number() }).optional(),
  /** 整个项目的步骤依赖图（「依赖图」标签照它画）；旧版 pg 没给、给的认不出都是 null，标签页提示更新 pg。 */
  graph: graphSchema.nullable().catch(null).default(null),
});
export type ProjectDetail = z.infer<typeof projectDetailSchema>;

/** 一个项目名下全部的步：需求名下、零碎修补、候选；没这个项目是空的。 */
export function stepRowsOf(detail: Pick<ProjectDetail, "requirements" | "fixes" | "candidates"> | undefined): StepRow[] {
  return detail ? [...detail.requirements.flatMap((r) => r.steps), ...detail.fixes.steps, ...detail.candidates.steps] : [];
}

/** pg timezone show --json、pg groups --layers 的 timezone。 */
export const timezoneSchema = z.object({ configured: z.string().nullable(), effective: z.string() });
export type Timezone = z.infer<typeof timezoneSchema>;

export const layersSchema = z.object({
  projects: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      error: z.string().optional(),
      /** 项目键、代码检出和同步状态。读取失败的项目没有这几项。 */
      key: z.string().optional(),
      root: z.string().optional(),
      plan_sync: planSyncSchema.optional(),
      zero_commit: z.boolean().default(false),
      /** 项目模板语言（托管配置的 language）。 */
      language: z.enum(["en", "zh"]).nullable().catch(null).optional(),
    }),
  ),
  rows: z.array(rowSchema),
  overview: z.object({
    dates: z.array(z.string()),
    waiting_count: z.number(),
    projects: z.array(overviewProjectSchema),
    other_projects: z.array(overviewProjectSchema),
    waiting: z.array(waitingSchema),
  }),
  project_details: z.array(projectDetailSchema),
  /** 本机生效的时区：显示时刻和 pg 统计日切都按它（configured 是设置里填的，跟随系统为 null）。 */
  timezone: timezoneSchema.nullable().catch(null).default(null),
});
export type Layers = z.infer<typeof layersSchema>;

/** 服务端存着的四层数据：at 是取到的时刻（毫秒），error 是最近一次没取到的原因（有旧数据时照旧给）。 */
export const boardRpc = defineRpc({
  name: "board.get",
  /** refresh：先等一次新取的再回（会话多了少了时客户端要的）。 */
  input: z.object({ refresh: z.boolean().optional() }),
  output: z.object({
    data: layersSchema.nullable(),
    at: z.number().nullable(),
    error: problemSchema.nullable(),
  }),
});

/** 步的详情里的等你的事：跟总览的一样，项目可能不带。 */
const stepWaitingSchema = waitingSchema.partial({ project: true });
export type StepWaiting = z.infer<typeof stepWaitingSchema>;

export const stepDataSchema = stepRowSchema.extend({
  project: z.object({ id: z.string(), name: z.string() }),
  kind: z.string(),
  /**
   * 这一步走的几格（不部署的没有 merged），字由界面按 state 出。at：到这一格的时刻（Unix 秒），没到、没留下记录、部署早于合并的是 null；
   * tag：已部署那格选中的部署标签名，别的格、没有的是 null。旧版 pg 没给的都当 null。
   */
  track: z.array(z.object({ state: z.string(), at: z.number().nullable().default(null), tag: z.string().nullable().default(null) })),
  session: z.object({
    status: z.string(),
    name: z.string().nullable(),
    last_at: z.number().nullable(),
    provider: z.string().nullable(),
    model: z.string().nullable(),
    effort: z.string().nullable(),
  }),
  unavailable_agents: z.array(z.string()),
  scope: z.array(z.string()),
  intro: z.string(),
  sections: z.array(sectionSchema),
  blockers: z.array(blockerSchema),
  commits: z.array(z.object({ sha: z.string(), ts: z.number(), subject: z.string(), repo: z.string() })),
  waiting: z.array(stepWaitingSchema),
  /** 点到这一步或它的需求、还没算进等你的事的待办；领之前要你先点头的前提在这里。 */
  inbox_prerequisites: z.array(inboxItemSchema),
  resolved: z.array(inboxItemSchema),
  merged_on: z.string().nullable(),
  deployed_on: z.string().nullable(),
  branch_commits: z.object({ count: z.number(), last_at: z.number().nullable() }),
  /** 前置步（按 after 写的先后）和反推出来的后续步（按短名）；旧版 pg 没给当空的。 */
  after: z.array(stepLinkSchema).default([]),
  dependents: z.array(stepLinkSchema).default([]),
  /** 负责细化它的步：范围里点名它步文件的步，不论做没做完（含收进 done/ 的），按短名；旧版 pg 没给当空的，界面照旧读 detailed_by。 */
  detailers: z.array(stepLinkSchema).default([]),
  /** 这一步的项目正在部署；旧版 pg 没给当否。 */
  deploying: z.boolean().default(false),
  /** 所属需求的正式附件（attachments 是本步的）；没有、独立步、旧版 pg 没给当空的。 */
  req_attachments: z.array(attachmentSchema).default([]),
});
export type StepData = z.infer<typeof stepDataSchema>;

/** 步的详情（pg step-data），点开才取。project 是项目的 id。 */
export const stepRpc = defineRpc({
  name: "board.step",
  input: z.object({ project: z.string(), step: z.string() }),
  output: z.object({ data: stepDataSchema.nullable(), error: problemSchema.nullable() }),
});

// ---------- 收件箱：答复、办完、修改、撤回 ----------
// 四个都只写计划仓、刷新看板，不起会话、不给会话发消息。rev 是看板读到的版本：这件事在你看过之后变了，pg 就拒。
// 文字经标准输入交给 pg，不拼进命令行。

const inboxTarget = { project: z.string(), inbox: inboxSlug, rev: inboxRevision, lang: pgLangSchema.optional() };
const inboxWriteOutput = z.object({ ok: z.boolean(), error: problemSchema.nullable() });
/** 答复、修改交的：文字版交原文 text，提问卡交结构化的 answers（经标准输入交给 pg 的 --answers -），两样至少一样。 */
const inboxReply = z
  .object({ ...inboxTarget, text: z.string().optional(), answers: questionReplySchema.optional() })
  .refine((input) => input.text !== undefined || input.answers !== undefined, "Give text or answers");

/** 「答复」：给等你答复的事写答复（pg inbox respond）；答复必填。 */
export const inboxRespondRpc = defineRpc({
  name: "board.inbox-respond",
  input: inboxReply,
  output: inboxWriteOutput,
});

/** 「办完」：把一件等你去办的事标成办完（pg inbox done），备注可以不写。 */
export const inboxDoneRpc = defineRpc({
  name: "board.inbox-done",
  input: z.object({ ...inboxTarget, note: z.string().optional() }),
  output: inboxWriteOutput,
});

/** 「修改」：改待消化的事的答复或备注（pg inbox edit）；答复仍必填，备注可以清空。 */
export const inboxEditRpc = defineRpc({
  name: "board.inbox-edit",
  input: inboxReply,
  output: inboxWriteOutput,
});

/** 「撤回」：待消化的事退回待你处理（pg inbox reopen），写的答复或备注清掉。 */
export const inboxReopenRpc = defineRpc({
  name: "board.inbox-reopen",
  input: z.object(inboxTarget),
  output: inboxWriteOutput,
});

// ---------- 项目数据 ----------

/** 一组指标最近一次的结果：红、没量到、能收紧、不支持各是一串原文；missing 是能补测的套名。 */
const healthRunSchema = z.object({
  ts: z.number(),
  commit: z.string(),
  status: z.enum(["ok", "red", "unmeasured"]),
  red: z.array(z.string()),
  unmeasured: z.array(z.string()),
  tighten: z.array(z.string()),
  unsupported: z.array(z.string()).catch([]),
  missing: z.array(z.string()).catch([]),
});

/** 一项指标的提醒：现在几条，比比较点多了几条（负的是少了）。 */
const warningSchema = z.object({
  metric: z.string(),
  label: z.string(),
  count: z.number(),
  delta: z.number(),
  items: z.array(z.object({ text: z.string(), new: z.boolean() })),
  /** pg 照这一项自动登记的候选步，没登记是 null。 */
  step: z.object({ name: z.string(), title: z.string(), state: z.string() }).nullable().catch(null),
});
export type HealthWarning = z.infer<typeof warningSchema>;

const healthGroupSchema = z.object({
  repo: z.string(),
  name: z.string(),
  title: z.string(),
  enabled: z.boolean(),
  latest: healthRunSchema.nullable(),
  compared_at: z.number().nullable(),
  warn: z.array(warningSchema),
  /** 这一组所在仓库的主干最新的提交（完整提交号）和它的提交时刻（Unix 秒）；读不到是 null。 */
  head: z.string().nullable(),
  head_at: z.number().nullable(),
});
export type HealthGroup = z.infer<typeof healthGroupSchema>;

/**
 * 测试时长（spec/README.md "Test Duration History"）：status 是 ok、empty（还没有能用的跑次）、uncalibrated（这台机器还没定换算比）；
 * 后两种 days 是空的。days 从第一个点排到今天，seconds 跟 suites 同序，已换算成参考机秒数；某套第一次测之前是 null。
 */
export const testDurationSchema = z.object({
  status: z.enum(["ok", "empty", "uncalibrated"]),
  suites: z.array(z.object({ repo: z.string(), name: z.string() })),
  days: z.array(z.object({ date: z.string(), seconds: z.array(z.number().nullable()) })),
});
export type TestDuration = z.infer<typeof testDurationSchema>;

/** pg project-data 的输出（spec/README.md「项目数据」）。 */
export const projectDataSchema = z.object({
  project: z.object({ id: z.string(), name: z.string() }),
  no_deploy: z.boolean(),
  /** 项目不发布；旧版 pg 没给当不发布。 */
  no_release: z.boolean().default(true),
  /** 发布记录：一个仓库的一个版本标签一条，新的在前，steps 是这个版本头一次盖住的步的短名；旧版 pg 没给当空的。 */
  releases: z.array(releaseSchema.extend({ steps: z.array(z.string()).default([]) })).default([]),
  /** 镜像最后一次取远端成功的时刻（Unix 秒，几个仓库取最早的）；还没建好、没取成过是 null。 */
  fetched_at: z.number().nullable(),
  /** 最近一次复盘记下的那天（生效时区的日历日期 YYYY-MM-DD，pg review --mark 记的）；从没复盘过是 null。 */
  last_review_date: z.string().nullable().default(null),
  /** 各启用组最近检查的最早时刻。未启用代码健康或有组尚未检查时为 null。 */
  health_at: z.number().nullable(),
  loc: z.array(z.object({ date: z.string(), code: z.number(), test: z.number(), doc: z.number() })),
  /** 近 7 天每天的步骤合并数（spec/README.md "Merge Statistics"）。 */
  days: z.array(z.object({ date: z.string(), step_merges: z.number() })),
  /** 测试健康没配或关着是 null。 */
  test_duration: testDurationSchema.nullable().default(null),
  deploys: z.array(z.object({ ts: z.number(), commit: z.string(), note: z.string() })),
  health: z.array(healthGroupSchema),
  /** 测试健康：unset 是哪个仓库都没配过（只有这时提示一次），off 配了没开，on 开着。 */
  test_health: z.enum(["unset", "off", "on"]).catch("unset"),
  /** 对账提醒按类合并。普通名字用原文，Git 检查用仓库标签和钩子代号。 */
  reminder_details: z.array(z.object({
    kind: z.string(),
    names: z.array(z.union([z.string(), z.object({ repo: z.string(), hook: z.string() })])),
    limit: z.number().nullable().default(null),
  })).default([]),
});
export type ProjectData = z.infer<typeof projectDataSchema>;
export type LocDay = ProjectData["loc"][number];

/** 一个项目的项目数据，点开「项目数据」页才取；pg 说的话（不支持的原因等）按界面语言（lang）出。at 是这份数据取到的时刻（毫秒）。 */
export const projectDataRpc = defineRpc({
  name: "board.project-data",
  input: z.object({ project: z.string(), lang: pgLangSchema.optional() }),
  output: z.object({ data: projectDataSchema.nullable(), at: z.number().nullable(), error: problemSchema.nullable() }),
});

// ---------- 起会话 ----------

/**
 * 起会话的按钮：规划、开工、接手、重派、澄清、细化、部署、配置，计划同步冲突的「处理」，配测试健康的「配置」，
 * 待消化页的「消化」，项目数据页顶上的「复盘」、发布记录处的「配发布方式」（configure-release），「发布」段入口卡和待发布清单上的「发布」（release），想法和待决策的候选上的「立项」，候选页的「分流」，想法段头的「归类立项」（group），
 * 等你答复、等你去办和待消化单条上的「讨论」（discuss）。
 */
export const DISPATCH_KINDS = [
  "plan",
  "start",
  "resume",
  "reassign",
  "clarify",
  "detail",
  "deploy",
  "configure",
  "configure-release",
  "release",
  "sync",
  "health",
  "initial-commit",
  "digest",
  "review",
  "promote",
  "triage",
  "group",
  "discuss",
] as const;
export type DispatchKind = (typeof DISPATCH_KINDS)[number];
export const PLAN_MODES = ["interactive", "organize", "advance"] as const;
export type PlanMode = (typeof PLAN_MODES)[number];
export const AUTO_DEPLOY_TIMINGS = ["end", "asap"] as const;
export type AutoDeployTiming = (typeof AUTO_DEPLOY_TIMINGS)[number];
export const AUTO_DEPLOY_LABEL = "pg.autodeploy";
export const AUTO_DEPLOY_TIMING_LABEL = "pg.autodeploy-timing";

export function autoDeployTiming(labels: Labels): AutoDeployTiming | null {
  if (labels[AUTO_DEPLOY_LABEL] !== "1") return null;
  return labels[AUTO_DEPLOY_TIMING_LABEL] === "asap" ? "asap" : "end";
}
export const CLARIFY_MODES = ["shared", "per-requirement"] as const;
export type ClarifyMode = (typeof CLARIFY_MODES)[number];
export const CLARIFY_MODE_LABEL = "pg.clarify-mode";
/** 「归类立项」确认框上次选的澄清方式：存在 Paseo 给插件的设置里（主机级，各设备一样），第一次是「所有需求一个会话」。 */
export const GROUP_CLARIFY = defineSettings({
  id: "group-clarify",
  scope: "host",
  version: 1,
  schema: z.object({ mode: z.enum(CLARIFY_MODES).default("shared") }),
});
export interface AutoDeployPreference {
  enabled: boolean;
  timing: AutoDeployTiming;
}

/** 规划框按项目记住自动部署开关与时机，各设备共用主机设置。 */
export const PLAN_AUTO_DEPLOY = defineSettings({
  id: "plan-auto-deploy",
  scope: "host",
  version: 1,
  schema: z.object({ projects: z.record(z.string(), z.union([
    z.boolean().transform((enabled) => ({ enabled, timing: "end" as const })),
    z.object({ enabled: z.boolean(), timing: z.enum(AUTO_DEPLOY_TIMINGS).default("end") }),
  ])).default({}) }),
});

/** 插件派的会话都打这个标签（pg.plugin），列会话、认小标记、看板对会话都靠它。 */
export const PLUGIN_LABEL = "projectgarden";

/** 确认框里能勾「自动立项」（澄清叫「自动澄清」）的三种：立项（含候选立项）、归类立项、澄清。 */
export const AUTO_KINDS = ["promote", "group", "clarify"] as const;
/** 勾了自动派出的会话打这个标签，值是 AUTO_VALUE：不追问，照 dev-workflow「Auto promotion」自己定。 */
export const AUTO_LABEL = "pg.auto";
export const AUTO_VALUE = "1";

export function autoAllowed(kind: DispatchKind): boolean {
  return (AUTO_KINDS as readonly string[]).includes(kind);
}

export function isAutoSession(labels: Readonly<Record<string, string>>): boolean {
  return labels["pg.plugin"] === PLUGIN_LABEL && labels[AUTO_LABEL] === AUTO_VALUE;
}

/** 做一步的三个按钮：开工（领待开工的步）、接手（接着做已暂停的步）、重派（出错没人管的步）。按步占位，会话起在这一步的工作副本里。 */
export type StepKind = "start" | "resume" | "reassign";

export function isStepKind(kind: DispatchKind): kind is StepKind {
  return kind === "start" || kind === "resume" || kind === "reassign";
}

/** 规划会话包括澄清、细化、同步冲突处理、消化、复盘、立项、分流、归类立项和讨论：一个项目同时只开一个（占位、pg.key 照它）。 */
type PlanKind = "plan" | "clarify" | "detail" | "sync" | "digest" | "review" | "promote" | "triage" | "group" | "discuss";

export function isPlanKind(kind: string | undefined): kind is PlanKind {
  return (
    kind === "plan" ||
    kind === "clarify" ||
    kind === "detail" ||
    kind === "sync" ||
    kind === "digest" ||
    kind === "review" ||
    kind === "promote" ||
    kind === "triage" ||
    kind === "group" ||
    kind === "discuss"
  );
}

/** 会话标签 pg.key。规划会话用它标明项目，互斥按下面的占位算。做一步的按步，部署、配置、发布、配测试健康按项目。 */
export function sessionKey(kind: DispatchKind, project: string, step?: string | null): string {
  if (isStepKind(kind)) return `step:${project}/${step ?? ""}`;
  if (isPlanKind(kind)) return `plan:${project}`;
  return `${kind}:${project}`;
}

export interface DispatchSubject {
  kind: DispatchKind;
  project: string;
  step?: string | null;
  req?: string | null;
  /** 一次立项带想法编号，或带一条候选的短名。 */
  ideas?: readonly string[] | null;
  candidate?: string | null;
  /** 讨论：哪一件收件箱事项（短名）。 */
  inbox?: string | null;
  /** 归类立项选的澄清方式。 */
  clarifyMode?: ClarifyMode;
  /** 确认框勾了「自动立项」「自动澄清」：只在 AUTO_KINDS 上有效，别的种类带了服务端拒绝。 */
  auto?: true;
}

/** 独占键 claims 跟另一方的独占键或共享键 under 相撞时互斥。两边只共享一把键时可以并行。 */
export interface SessionReservation {
  kind: string | undefined;
  project: string;
  claims: readonly string[];
  under: readonly string[];
  /** pg 给的需求会话关联，及是否建了需求、是否只建了需求。 */
  linked: readonly Pick<SessionLink, "id" | "created" | "created_only">[];
}

type RequirementLinks = Pick<Requirement, "from_idea" | "sessions">;

export function sessionReservation(
  { kind, project, step, req, ideas, candidate, inbox }: DispatchSubject,
  requirement: RequirementLinks | null = { from_idea: [], sessions: [] },
): SessionReservation {
  const key = sessionKey(kind, project, step);
  const base: SessionReservation = { kind, project, linked: [], claims: [key], under: [] };
  if (!isPlanKind(kind) || kind === "sync") return base;
  const under = [key];
  if (kind === "promote") {
    const claims = candidate ? [`${key}/candidate/${candidate}`] : [...new Set(ideas ?? [])].map((id) => `${key}/idea/${id}`);
    return { ...base, claims, under };
  }
  // 讨论按单件事项占位：同一件互斥，不同件、跟别的规划会话并行，跟同步冲突整仓互斥
  if (kind === "discuss") return { ...base, claims: inbox ? [`${key}/inbox/${inbox}`] : [], under };
  if (kind === "clarify" || kind === "detail") {
    // 已派出的需求会话标签只有 req。用看板上的需求补齐来源键，认出还在做的想法或候选立项。
    const reqKeys = req ? [`${key}/req/${req}`] : [];
    if (req && requirement) {
      reqKeys.push(`${key}/candidate/${req}`, ...requirement.from_idea.map((id) => `${key}/idea/${id}`));
    }
    const linked = requirement?.sessions.filter((s) => s.source === "paseo") ?? [];
    return kind === "detail" && step
      ? { ...base, claims: [`${key}/step/${step}`], under: [...under, ...reqKeys], linked }
      : { ...base, claims: reqKeys, under, linked };
  }
  return { ...base, claims: [`${key}/${kind}`], under };
}

type Labels = Readonly<Record<string, string>>;

/** 标签沿用 pg.key 和已有的种类、对象字段，派出时间不影响互斥。 */
export function labeledReservation(labels: Labels): SessionReservation | null {
  if (labels["pg.plugin"] !== PLUGIN_LABEL) return null;
  const kind = labels["pg.kind"];
  const project = labels["pg.project"];
  if (isPlanKind(kind)) {
    if (!project) return null;
    return sessionReservation({
      kind,
      project,
      req: labels["pg.req"],
      step: labels["pg.step"],
      ideas: labelIdeas(labels["pg.idea"]),
      candidate: labels["pg.candidate"],
      inbox: labels["pg.inbox"],
    }, null);
  }
  const key = labels["pg.key"];
  return key ? { kind, project, claims: [key], under: [], linked: [] } : null;
}

export type SessionConflict = "session-running" | "planning-session-running" | "planning-blocks-sync" | "sync-running";

/** 从要派的一方看互斥原因。同步冲突独占项目键，其余规划会话共享项目键。 */
export function reservationConflict(request: SessionReservation, held: SessionReservation): SessionConflict | null {
  const overlaps =
    request.claims.some((key) => held.claims.includes(key) || held.under.includes(key)) ||
    held.claims.some((key) => request.under.includes(key));
  if (!overlaps) return null;
  if (!isPlanKind(request.kind)) return "session-running";
  if (request.kind === "sync" && held.kind !== "sync") return "planning-blocks-sync";
  if (held.kind === "sync" && request.kind !== "sync") return "sync-running";
  return "planning-session-running";
}

/** 讨论会话没归档、没关闭（含空闲、本轮结束、出错）就占着它那件事：看板入口、派发拦重复和 pg_sessions 的 held 都照它。 */
export function discussionOpen(agent: Pick<SessionActivity, "labels" | "status" | "archivedAt">): boolean {
  return agent.labels["pg.plugin"] === PLUGIN_LABEL && agent.labels["pg.kind"] === "discuss" && !agent.archivedAt && agent.status !== "closed";
}

export function isGroupSession(labels: Labels): boolean {
  return labels["pg.plugin"] === PLUGIN_LABEL && labels["pg.kind"] === "group";
}

export function isPerRequirementGroup(labels: Labels): boolean {
  return isGroupSession(labels) && labels[CLARIFY_MODE_LABEL] === "per-requirement";
}

/** 插件派的会话里，改过需求页就算在追问、拆分它的种类；别的种类（讨论、消化、复盘、分流等）只有建了这条需求才算。 */
const REQUIREMENT_EDIT_HOLDS: readonly string[] = ["plan", "clarify", "detail", "promote", "group"];

function holdsLinkedRequirement(request: SessionReservation, agent: { id: string; labels: Labels }): boolean {
  const link = request.linked.find((entry) => entry.id === agent.id);
  if (!link) return false;
  if (agent.labels["pg.plugin"] === PLUGIN_LABEL && !REQUIREMENT_EDIT_HOLDS.includes(agent.labels["pg.kind"] ?? "") && !link.created) return false;
  return !(request.kind === "clarify" && link.created_only && isPerRequirementGroup(agent.labels));
}

/** pg 记录的需求关联也算占着需求，插件派的会话看种类。分会话归类立项只建了需求页时仍可单独派澄清。 */
export function sessionConflict(request: SessionReservation, agent: { id: string; labels: Labels } & Partial<SessionActivity>): SessionConflict | null {
  const held = labeledReservation(agent.labels);
  const conflict = (held && reservationConflict(request, held)) ?? (holdsLinkedRequirement(request, agent) ? "planning-session-running" : null);
  if (conflict) return conflict;
  return request.kind === "deploy" && request.project === agent.labels["pg.project"] && agent.status !== undefined
    && inlineDeployActive({ ...agent, status: agent.status }) ? "session-running" : null;
}

/** 看板入口和派发共用。空闲的会话也占着；有专门的澄清会话时，归类会话让出入口。 */
export function clarificationHolder<A extends SessionActivity>(agents: Iterable<A>, request: SessionReservation): A | undefined {
  if (request.kind !== "clarify") return;
  const labeled: A[] = [];
  const recorded = new Map<string, A>();
  let linkedGroup = false;
  for (const agent of agents) {
    if (agent.archivedAt || agent.status === "closed" || agent.background === true) continue;
    const held = labeledReservation(agent.labels);
    if (held && reservationConflict(request, held) === "planning-session-running") labeled.push(agent);
    else if (holdsLinkedRequirement(request, agent)) recorded.set(agent.id, agent);
    if (isGroupSession(agent.labels) && request.linked.some((entry) => entry.id === agent.id)) linkedGroup = true;
  }
  const related = [...labeled, ...request.linked.flatMap(({ id }) => recorded.get(id) ?? [])];
  const dedicated = linkedGroup ? labeled.filter((a) => a.labels["pg.kind"] === "clarify") : [];
  return (dedicated.length ? dedicated : related).sort(compareSessionPriority)[0];
}

/** 正在立项的候选短名：held 里这个项目种类 promote、带候选占位（标签 pg.candidate）的。分流跳过它们。 */
export function promotingCandidates(held: readonly SessionReservation[], project: string): Set<string> {
  const prefix = `${sessionKey("promote", project)}/candidate/`;
  return new Set(
    held
      .filter((r) => r.kind === "promote" && r.project === project)
      .flatMap((r) => r.claims)
      .filter((claim) => claim.startsWith(prefix))
      .map((claim) => claim.slice(prefix.length)),
  );
}

/** 正被讨论的收件箱事项短名：held 里这个项目种类 discuss 的单件占位。消化跳过它们，自动整理、自动推进照 pg_sessions 的 held 跳过。 */
export function discussedInbox(held: readonly SessionReservation[], project: string): Set<string> {
  const prefix = `${sessionKey("discuss", project)}/inbox/`;
  return new Set(
    held
      .filter((r) => r.kind === "discuss" && r.project === project)
      .flatMap((r) => r.claims)
      .filter((claim) => claim.startsWith(prefix))
      .map((claim) => claim.slice(prefix.length)),
  );
}

/** 归类立项只列空闲的、已拿到编号的想法。总数和空闲数分别判断。 */
export function groupIdeas<I extends { id: string | null }>(ideas: readonly I[], project: string, held: readonly SessionReservation[]) {
  const registered = ideas.filter((idea) => idea.id !== null);
  if (registered.length < 2) return "group-too-few";
  const key = sessionKey("group", project);
  const promoting = new Set(held.filter((r) => r.kind === "promote" && r.project === project).flatMap((r) => r.claims));
  const free = registered.filter((idea) => !promoting.has(`${key}/idea/${idea.id}`));
  if (!free.length) return "group-none-free";
  if (free.length === 1) return "group-one-free";
  return free;
}

/** Paseo 的启动和运行状态。 */
export const LIVE_STATUSES: readonly string[] = ["initializing", "running"];

export const ADVANCE_DONE = "pg.advance.done";
export const ADVANCE_DEPLOY = "pg.advance.deploy";
export const ADVANCE_REOPENS = "pg.advance.reopens";

export interface SubagentActivity {
  running: boolean;
  waitingId?: string;
}

export interface SessionActivity {
  id: string;
  status: string;
  labels: Labels;
  parentAgentId?: string | null;
  archivedAt?: string | null;
  metadata?: Readonly<Record<string, unknown>> | null;
  /** 服务端用 Paseo 快照；实时叠加层把后台任务数收在 background。 */
  backgroundWork?: { count?: number; runningCount?: number } | null;
  background?: number | boolean;
  pending?: number;
  pendingPermissions?: readonly unknown[];
  activeAt?: number | null;
  updatedAt?: string | null;
  lastActivityAt?: string | null;
  subagents?: SubagentActivity;
  runtimeBusy?: boolean;
}

export function runningBackground(agent: Pick<SessionActivity, "background" | "backgroundWork">): number {
  return agent.backgroundWork?.runningCount ?? agent.backgroundWork?.count ?? (typeof agent.background === "number" ? agent.background : 0);
}

type StateFields = Pick<SessionActivity, "archivedAt" | "pending" | "pendingPermissions" | "status" | "background" | "backgroundWork" | "subagents" | "runtimeBusy">;

export function canUseRuntimeBusy(agent: Pick<StateFields, "status" | "archivedAt">): boolean {
  return !agent.archivedAt && (agent.status === "idle" || agent.status === "finished");
}

export function sessionActive(agent: StateFields): boolean {
  return !agent.archivedAt && (Boolean(agent.subagents?.running) || (agent.status !== "closed"
    && (LIVE_STATUSES.includes(agent.status) || runningBackground(agent) > 0 || (canUseRuntimeBusy(agent) && agent.runtimeBusy === true))));
}

function ownApproval(agent: StateFields): boolean {
  return agent.status !== "closed" && (agent.pending ?? agent.pendingPermissions?.length ?? 0) > 0;
}

export function sessionWaiting(agent: StateFields): boolean {
  return !agent.archivedAt && (ownApproval(agent) || Boolean(agent.subagents?.waitingId));
}

/** 自己有待批准的请求时先开主会话。 */
export function sessionReplyId(agent: SessionActivity): string {
  return ownApproval(agent) ? agent.id : agent.subagents?.waitingId ?? agent.id;
}

export function sessionTime(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "string") return null;
  const at = Date.parse(value);
  return Number.isNaN(at) ? null : at;
}

export type LiveState = "wait" | "run" | "error" | "finished" | "idle";
export function liveState(agent: StateFields & { attention?: boolean }): LiveState {
  if (sessionWaiting(agent)) return "wait";
  if (agent.subagents?.running) return "run";
  if (agent.status === "error") return "error";
  if (sessionActive(agent)) return "run";
  return agent.attention || agent.status === "finished" ? "finished" : "idle";
}

const URGENCY: Record<LiveState, number> = { wait: 0, run: 1, error: 2, finished: 2, idle: 2 };

/** 等回话、在跑、其余，各组再按最近活跃排。同分保留输入顺序。 */
export function compareSessionPriority(a: SessionActivity, b: SessionActivity): number {
  const at = (agent: SessionActivity) => agent.activeAt ?? sessionTime(agent.updatedAt) ?? sessionTime(agent.lastActivityAt) ?? 0;
  return URGENCY[liveState(a)] - URGENCY[liveState(b)] || at(b) - at(a);
}

export function plannerMode(labels: Labels): PlanMode | undefined {
  if (labels["pg.plugin"] !== PLUGIN_LABEL || labels["pg.kind"] !== "plan") return undefined;
  return PLAN_MODES.find((mode) => mode === labels["pg.mode"]);
}

/** 拾回时允许会话的运行时已经被 Paseo 回收（closed）。 */
export function advanceForProject(agent: SessionActivity, project: string): boolean {
  return !agent.archivedAt && agent.labels["pg.project"] === project && plannerMode(agent.labels) === "advance";
}

export function openAdvance(agent: SessionActivity): boolean {
  return plannerMode(agent.labels) === "advance" && !agent.archivedAt && agent.metadata?.[ADVANCE_DONE] !== true;
}

/** 会话出错或关闭后，即使还留有子代理或等批的快照也让出部署入口。 */
export function inlineDeployActive(agent: SessionActivity): boolean {
  const deploy = agent.metadata?.[ADVANCE_DEPLOY] as { inline?: unknown; inProgress?: unknown } | null | undefined;
  return openAdvance(agent) && agent.status !== "error" && agent.status !== "closed"
    && deploy?.inline === true && deploy.inProgress === true && (sessionActive(agent) || sessionWaiting(agent));
}

/**
 * 自动推进的顺手部署已经失败、自动重试也用完了（口径照 server/autodeploy.ts 的 attemptSchema）：尽快部署修补一轮后又失败
 * （incident 到 2），统一部署重试一趟又失败（n 到 2）。看板这时把部署还给人：恢复「等你部署」。
 */
export function autoDeployExhausted(agent: SessionActivity): boolean {
  const timing = autoDeployTiming(agent.labels);
  const deploy = agent.metadata?.[ADVANCE_DEPLOY] as { inProgress?: unknown; error?: unknown; incident?: unknown; n?: unknown } | null | undefined;
  if (!timing || !deploy || typeof deploy !== "object" || deploy.inProgress === true) return false;
  if (typeof deploy.error !== "string" || !deploy.error) return false;
  const count = timing === "asap" ? (deploy.incident ?? 1) : deploy.n;
  return typeof count === "number" && count >= 2;
}

export function dispatchedBy(agent: SessionActivity, planner: SessionActivity): boolean {
  return agent.labels["pg.plugin"] === PLUGIN_LABEL && agent.labels["pg.project"] === planner.labels["pg.project"]
    && agent.labels["pg.advance"] === planner.id;
}

/** 规划会话被回收时，本轮仍在跑或等批准的派出会话继续占位。 */
export function advanceInProgress(planner: SessionActivity, agents: Iterable<SessionActivity>): boolean {
  if (!openAdvance(planner)) return false;
  if (sessionActive(planner) || sessionWaiting(planner)) return true;
  for (const agent of agents) if (dispatchedBy(agent, planner) && (sessionActive(agent) || sessionWaiting(agent))) return true;
  return false;
}

const modelChoiceSchema = z.object({
  provider: z.string(),
  /** Paseo 的完整模型名，起会话、模型表、步的详情里记的都是它。 */
  id: z.string(),
  name: z.string(),
  efforts: z.array(z.string()),
  /** 档的显示名，照 Paseo 给的（shared/models.ts 的 OfferedModel）。 */
  effortLabels: z.record(z.string(), z.string()).optional(),
});
export type ModelChoice = z.infer<typeof modelChoiceSchema>;

/**
 * 模型表一格的建议是怎么来的（确认框写来源用）：row 是格键（「backend/hard」「dispatch」）；fallback 是这格没有
 * 能用的、pg 给的是兜底那格；gone 是这格写了但 pg 的名单里没有了（written 是写的什么）；没写的 gone 是 false。
 */
const originSchema = z.object({
  row: z.string(),
  fallback: z.boolean(),
  gone: z.boolean(),
  written: modelPickSchema.nullable(),
});
export type Origin = z.infer<typeof originSchema>;

/**
 * 一格的来历，照 pg models show 的格子：cell 是项目那张表（--project）的，base 是本机默认表的。项目没写、
 * 跟着默认表的格，写了没写、没了没有看默认表；gone 给了的（pg next 的 suggestions.gone，连通配那格也算进去）照它。
 */
export function originOf(row: string, cell: Cell | undefined, base: Cell | undefined, gone?: boolean): Origin {
  const own = Boolean(cell?.here);
  const lost = gone ?? (own ? Boolean(cell?.gone) : Boolean(base?.gone));
  const written = (own ? cell?.here : base?.here) ?? null;
  return { row, fallback: lost || cell?.from === "fallback", gone: lost, written: lost ? written : null };
}

/**
 * 会话格的模型从哪来：立项与澄清、步骤细化、复盘两张表都没写时跟规划，来历就是规划那格的（row 是 dispatch，确认框写「跟规划」、
 * 权限链加上规划）；别的照本格。pg 的 from 只说到「跟规划」，分不出跟的是项目的还是本机默认的规划，所以照两张表的 here 自己走。
 */
export function sessionOrigin(row: string, shown: Record<string, Cell | undefined>, defaults: Record<string, Cell | undefined>): Origin {
  const follows = PARENT_ROW[row] === "dispatch" && !shown[row]?.here && !defaults[row]?.here;
  return follows ? originOf("dispatch", shown.dispatch, defaults.dispatch) : originOf(row, shown[row], defaults[row]);
}

/**
 * 照四层数据里的步（主类型和难度）、pg models show 的两张表和 Paseo 的快照，拼出起会话用的模型表。
 * 不调 pg next（pg next 会串行 git fetch 远端，开确认框不能等它）。
 */
export function buildModels(
  boardSteps: readonly Pick<StepRow, "step" | "difficulty" | "types">[],
  shown: Record<string, Cell | undefined>,
  defaults: Record<string, Cell | undefined>,
  offered: Offered[],
): Omit<Models, "error" | "cells" | "cached"> & { cells: Record<string, ModelPick | null> } {
  const steps: Record<string, ModelPick | null> = {};
  const origins: Record<string, Origin> = {};
  for (const item of boardSteps) {
    const kind = item.types[0];
    if (!kind || !item.difficulty) {
      steps[item.step] = null;
      continue;
    }
    const row = `${kind}/${item.difficulty}`;
    steps[item.step] = shown[row]?.used ?? null;
    origins[item.step] = originOf(row, shown[row], defaults[row]);
  }
  const sessions = Object.fromEntries(
    SESSION_CELLS.map((row) => [row, { pick: shown[row]?.used ?? null, origin: sessionOrigin(row, shown, defaults) }]),
  );
  return {
    steps,
    origins,
    sessions,
    // 兜底那一家用不了时 pg 的 used 是 null：取写的那个（项目没写取本机默认的），确认框才说得出「兜底也派不了」而不是「没设」
    fallback: shown.fallback?.used ?? shown.fallback?.here ?? defaults.fallback?.here ?? null,
    cells: Object.fromEntries(Object.entries(shown).map(([row, cell]) => [row, cell?.used ?? null])),
    owned: Object.entries(shown).filter(([, cell]) => cell?.here).map(([row]) => row),
    choices: choicesOf(offered),
    offered,
  };
}

/**
 * 一个项目起会话用的模型：steps 是项目各步照主类型和难度查模型表得到的主会话建议（没登记的是 null），cells 是模型表各格实际用的，
 * origins 是那条建议出自模型表哪一格，sessions 是五个会话格（shared/models.ts SESSION_CELLS）各自实际用的和来历，
 * fallback 是「兜底」那行（那一家用不了时是写的那个），owned 是项目覆盖表自己写了的格（确认框回写到本机默认时提醒用）。
 * choices 是 Paseo 里派得了的每一家的模型（弹出来让你选时列它），offered 是 Paseo 里的每一家（显示名、权限模式、用不了的原因），
 * 弹框说清哪一家用不了、会不会停下来等人点用它；cached 是 pg 缓存的显示名（那一家用不了、Paseo 里没了时写原因用）。
 */
export const modelsRpc = defineRpc({
  name: "board.models",
  input: z.object({ project: z.string() }),
  output: z.object({
    steps: z.record(z.string(), modelPickSchema.nullable()),
    origins: z.record(z.string(), originSchema),
    sessions: z.record(z.string(), z.object({ pick: modelPickSchema.nullable(), origin: originSchema })).default({}),
    fallback: modelPickSchema.nullable(),
    /** 模型表每一格开工时实际用的（pg models show --project 的 used），没在 steps 里的步按主类型和难度查它。 */
    cells: z.record(z.string(), modelPickSchema.nullable()).default({}),
    owned: z.array(z.string()).default([]),
    choices: z.array(modelChoiceSchema),
    offered: z.array(offeredSchema),
    cached: cachedSchema.optional(),
    error: problemSchema.nullable(),
  }),
});

/** 界面拿到的（解析过、默认值补上了的）。 */
export type Models = z.output<(typeof modelsRpc)["output"]>;

/** 补充要求最多几个字（UTF-16 码元，跟输入框的 maxLength 一个算法）：确认框截在这里，服务端超了不派。 */
export const EXTRA_MAX = 2000;

/**
 * 起一个会话。req、step 照按钮的动作带；model 是确认框里定的（查到的或你换的）。modeId 是确认框里定的权限模式（这一次单独换的，
 * 或勾了「同时应用到配置」时框里显示的），服务端照这一家现在的模式清单核了才用；没带照设置解析（shared/modes.ts cellMode）。
 * extra 是确认框里写的补充要求原文，接在开场白最后（server/guard.ts promptFor）；没写不带。
 * 讨论（discuss）必带 inbox（哪一件事项）；draft 是从答复、办完、修改弹窗切过来时带的未提交草稿，开场白里逐行引用、标明只是初步想法。
 */
export const dispatchRpc = defineRpc({
  name: "board.dispatch",
  input: z.object({
    kind: z.enum(DISPATCH_KINDS),
    project: z.string(),
    mode: z.enum(PLAN_MODES).optional(),
    autoDeploy: z.boolean().optional(),
    autoDeployTiming: z.enum(AUTO_DEPLOY_TIMINGS).optional(),
    clarifyMode: z.enum(CLARIFY_MODES).optional(),
    /** 勾了自动：种类不对的由服务端按问题码 auto-not-available 拒（界面照词典出字），不在这里拦。 */
    auto: z.literal(true).optional(),
    req: z.string().nullable().optional(),
    step: z.string().nullable().optional(),
    /** 立项：立哪几条想法（一起立成一条需求，至少一条），或哪条候选（候选的短名）。 */
    ideas: z.array(ideaId).min(1).nullable().optional(),
    candidate: z.string().nullable().optional(),
    model: modelPickSchema,
    modeId: z.string().nullable().optional(),
    extra: z.string().nullable().optional(),
    inbox: inboxSlug.nullable().optional(),
    draft: z.string().max(EXTRA_MAX * 2).nullable().optional(),
    /** 界面语言：pg 报的原话跟界面一个语言；会话标题和开工提示照项目语言。 */
    lang: pgLangSchema.optional(),
  }).superRefine(({ kind, mode, autoDeploy, autoDeployTiming, clarifyMode, auto, inbox, draft }, ctx) => {
    if ((kind === "discuss") !== Boolean(inbox)) {
      ctx.addIssue({ code: "custom", path: ["inbox"], message: "An inbox item is required for discuss dispatches only" });
    }
    if (draft != null && kind !== "discuss") {
      ctx.addIssue({ code: "custom", path: ["draft"], message: "A draft is available only for discuss dispatches" });
    }
    if ((kind === "plan") !== (mode !== undefined)) {
      ctx.addIssue({ code: "custom", path: ["mode"], message: "A planning mode is required for plan dispatches only" });
    }
    if (autoDeploy !== undefined && (kind !== "plan" || mode !== "advance")) {
      ctx.addIssue({ code: "custom", path: ["autoDeploy"], message: "Automatic deployment is available only in auto-advance mode" });
    }
    if (autoDeployTiming !== undefined && (kind !== "plan" || mode !== "advance" || autoDeploy !== true)) {
      ctx.addIssue({ code: "custom", path: ["autoDeployTiming"], message: "A deployment timing requires automatic deployment in auto-advance mode" });
    }
    if (clarifyMode !== undefined && kind !== "group") {
      ctx.addIssue({ code: "custom", path: ["clarifyMode"], message: "A clarification mode is available only for group promotion" });
    }
    if (clarifyMode !== undefined && auto) {
      ctx.addIssue({ code: "custom", path: ["clarifyMode"], message: "Auto group promotion opens one session per requirement and takes no clarification mode" });
    }
  }),
  output: z.object({
    ok: z.boolean(),
    error: problemSchema.nullable(),
    title: z.string().nullable(),
    agentId: z.string().nullable(),
    /** 读回来的模型、思考强度、权限模式跟设的对不上时，每处不一样一条（readback-model 等，带 expected、got）。 */
    mismatch: z.array(problemSchema).nullable(),
  }),
});

/** 看板的「继续推进」。写入拾回以后，提示发不出也返回原会话和警告。 */
export const reopenAdvanceRpc = defineRpc({
  name: "board.reopen-advance",
  input: z.object({ project: z.string().min(1), agentId: z.string().min(1) }),
  output: z.discriminatedUnion("ok", [
    z.object({ ok: z.literal(true), agentId: z.string(), warning: problemSchema.nullable() }),
    z.object({ ok: z.literal(false), error: problemSchema }),
  ]),
});

/**
 * 派出去以后会话起没起来：插件在后台盯一小段时间（server/startwatch.ts），界面隔几秒来问。
 * watching 还在盯；ok 起来了（或者插件不记得这个会话，比如中间重起了）；failed 刚起就出错了，error 写它和收拾成什么样。
 */
export const dispatchWatchRpc = defineRpc({
  name: "board.dispatch-watch",
  input: z.object({ agentId: z.string() }),
  output: z.object({ state: z.enum(["watching", "ok", "failed"]), error: problemSchema.nullable() }),
});

/** 「回话」：pg 给的会话号对到 Paseo 里的会话。 */
export const replyRpc = defineRpc({
  name: "board.reply",
  input: z.object({ sessionId: z.string() }),
  output: z.object({ agentId: z.string().nullable(), error: problemSchema.nullable() }),
});

// ---------- 模型表那一格换成派得了的模型（界面判断一点派不派、测试都用它） ----------

export function findChoice(choices: ModelChoice[], pick: ModelPick | null | undefined): ModelChoice | undefined {
  if (!pick) return undefined;
  return choices.find((c) => c.provider === pick.provider && c.id === pick.model);
}

/**
 * 模型对上了、思考强度对不上的原因（界面照它出字，client/texts.ts presetNoteText）：no-efforts 模型表写了档、这个模型没有档可选，
 * effort-gone 这个模型没有写的那一档，effort-unset 模型表没写档；model 是模型的显示名。
 */
export type PresetNote =
  | { code: "no-efforts"; effort: string; model: string }
  | { code: "effort-gone"; effort: string; model: string }
  | { code: "effort-unset" };

/**
 * 模型表写的模型换成名单里插件派得了的那一项。exact：模型、思考强度都照写的对上了，可以一点就派；
 * 对不上的（思考强度没写、这个模型没有这一档）思考强度留空交给提供方，弹出来让你看一眼，note 写为什么。
 * 模型本身对不上（Paseo 里没有这个模型、这一家用不了）的返回 null。
 */
export function preset(
  choices: ModelChoice[],
  pick: ModelPick | null | undefined,
): { pick: ModelPick; exact: boolean; note: PresetNote | null } | null {
  const choice = findChoice(choices, pick);
  if (!pick || !choice) return null;
  const base = { provider: choice.provider, model: choice.id };
  if (!choice.efforts.length)
    return {
      pick: { ...base, effort: null },
      exact: !pick.effort,
      note: pick.effort ? { code: "no-efforts", effort: pick.effort, model: choice.name } : null,
    };
  if (pick.effort && choice.efforts.includes(pick.effort)) return { pick: { ...base, effort: pick.effort }, exact: true, note: null };
  return {
    pick: { ...base, effort: null },
    exact: false,
    note: pick.effort ? { code: "effort-gone", effort: pick.effort, model: choice.name } : { code: "effort-unset" },
  };
}

/**
 * 还没开工的步该用哪个模型：pg next 给了建议的照它，没给的（等前置步、需求没澄清、候选）按主类型和难度查模型表那一格；
 * 再经 preset 核对插件派得了、思考强度对得上，对不上的返回 null（不写推荐）。
 */
export function suggestedPick(
  models: Pick<Models, "steps" | "cells" | "choices">,
  step: { step: string; difficulty: string | null; types: string[] },
): ModelPick | null {
  const kind = step.types[0];
  const row = kind && step.difficulty ? (models.cells?.[`${kind}/${step.difficulty}`] ?? null) : null;
  const known = preset(models.choices, models.steps[step.step] ?? row);
  return known?.exact ? known.pick : null;
}
