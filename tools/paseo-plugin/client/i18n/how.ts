// 词典：命名空间 how。设置「怎么运转」页（client/how.tsx）的说明文字；行上的状态、按钮名用 common 的 waiting、action、state、mark。
// 英文是母版，中文同键（见 mirror.ts）。
import type { Mirror } from "./mirror";

const en = {
  /** 一件事走的六站（部署、发布可选）：站名、谁来做、做什么。 */
  station: {
    propose: {
      name: "Propose",
      you: "You",
      session: "Current session",
      what: "You say what you want; the session asks until it's clear and records it as a requirement",
    },
    split: {
      name: "Plan",
      session: "Planning session",
      what: "The project timeline keeps requirements that need clarification or have no steps in {{stage}}. After confirmation, a requirement with no steps shows {{status}}. Open it and click {{button}} to plan its steps. While a planning session's current turn is writing a confirmed requirement or its steps and none has started, the requirement shows {{detailing}} in {{stage}}; click it to open that session. When the turn ends, it moves to {{develop}}. The section dot takes the warning color when clarification is needed and the theme accent when only detailing is pending. While a clarification session is running and not waiting on a question card or an approval, that requirement no longer counts as needing you: the dot turns the theme accent with a spinning ring. It goes back to the warning color as soon as the session asks again or stops before the requirement is confirmed.",
    },
    start: {
      name: "Start",
      session: "Step session",
      what: "Takes a step and builds it in its own worktree; the model comes from the model table",
    },
    merge: {
      name: "Merge",
      session: "Same session",
      what: "Once all checks pass, merges into main",
    },
    deploy: {
      name: "Deploy",
      you: "You click {{button}}",
      session: "Deploy session",
      what: "The deploy session runs the deploy command (automatic) or follows the deploy notes (manual). At the top of the Deploy stage on the Projects page, one card covers the whole project (Ready to deploy, Deploying, or a deploy session that needs your reply), separate from the fully merged requirements below. When requirements or small fixes still in Develop have merged steps, the card's second line says how many and opens the Deploy list. While an auto-advance run with automatic deployment is still working, the card reads Auto-deploy queued and its button becomes a secondary Manual deploy that asks first, and the project's pending deployment leaves Needs you. Projects that don't deploy skip this stage",
    },
    release: {
      name: "Release",
      you: "You publish",
      what: "You publish a version the way the project's release method says (set it on the Project data page). A step is released once every release target it affects has a formal version tag. The card at the top of the Release stage opens the Release list; its Release button starts a release session, which confirms versions with you on a question card. Waiting for a version adds nothing to Needs you, and auto-advance never publishes. Projects that don't release skip this stage; projects with neither stage finish at merge",
    },
  },
  /** 部署、发布两站站名旁的小标记。 */
  optional: "Optional",
  /** 格子图下面一句：没开部署、发布的步少哪几格，最后一格叫什么。 */
  trackNote:
    "Steps that don't deploy skip {{deployed}}; steps that don't release end at {{live}}; steps with neither skip {{merged}} and end at {{done}}",
  /** 提出那站下面的「AI 拟定」图例：什么意思、什么时候去掉。 */
  aiDrafted:
    "AI made the choices for a requirement confirmed by Auto-promote or Auto-clarify, so it carries this badge, as do those sessions' {{promoting}} and {{clarifying}} lines while they run. It goes away once you review every AI-drafted choice in a planning session and the requirement is confirmed again.",
  section: {
    flow: "How work flows",
    track: "A step's stages",
    model: "Which model",
  },
  /** 做一步的三个按钮点了做什么。 */
  step: {
    start: "Takes a step and works on a new branch off main",
    resume: "Continues on the existing branch, picking up from the pause reason",
    reassign: "For a failed merge or session error nobody is handling: starts a session to find the cause and finish",
    note: "Start and Resume don't appear while a prerequisite step, an overlapping scope, the parallel limit or a requirement that needs answers is in the way; Reassign is under Needs you.",
  },
  /** 待你处理的各类说明。 */
  waiting: {
    clarify: "Starts a planning session that asks you",
    reply: "Opens the session waiting for your reply (a step or deploy session, or a planning session with an unanswered question card, tagged “N to answer”)",
    "inbox-respond": "Opens the same question card as in a session (pick options or write a reply); it's saved to the plan, and an unsent draft stays on this device",
    "inbox-done": "Click it once you've done the to-do; you can leave a note",
    reassign: "Starts a new session to carry on",
    "stopped-unmerged": "Shows when the step stopped. Opens its session when it is available.",
    deploy: "Starts a deploy session",
    configure: "Starts a session to set up the deploy method",
    note: "Each shows on its own project in the Projects page, and the orange badge on the project counts them; click a button to handle one.",
    digest: "Items you respond to or mark done move to To digest at the top of the project's Requirements tab. Until a planning session digests them into the plan, you can edit or reopen them there, or click Digest to hand them all to one planning session.",
    discuss: "Discuss, beside Respond, Done, Edit and Reopen and in the footer of their dialogs, starts a planning session about that one item with your unsent draft and opens it. The session writes the outcome into the plan and clears the item; a to-do is cleared only once you confirm it's done or agree to drop it. While the session is open the button reads Discussing, Reply or Open session.",
  },
  /** 侧栏「项目」行尾的进行中指示和它弹出的会话菜单。 */
  sidebar: "The Projects row in the Paseo sidebar shows a stage icon and a count for each stage with sessions running or waiting for your reply: planning, steps in progress, projects deploying, and release sessions (the blossom). A session waiting on a question card or an approval turns the icon and count orange; if nothing in that stage is running, the ring stops spinning. Hover an icon (on a phone, tap it) to list that stage's sessions by project, with the ones waiting for you on top in orange; click one to jump into it (straight to the subagent awaiting approval). Items running in a terminal open their step or deploy list on the board. All spinners in the plugin turn in step with Paseo's own running rings and stay still when the system reduces motion. Click Projects while viewing a session of an added project to switch the board to that project (on a phone, it opens that project's page: Back returns to the session, the breadcrumb to the project list); anywhere else it keeps the project you last viewed. The seed icon at the end of the row (a popover on desktop, a bottom drawer on a phone) and the command palette's “Ideas” open the same Ideas panel on any page. Its top line shows the chosen project (likewise that session's project first) with its icon and the number of items it lists; click it to swap the area below for a project list with a search box, in your project order with each project's count, and pick another project (arrow keys and Enter on desktop); with only one project it doesn't open. The icon at the right of that line goes to the project's page, and closes the list while it's open. The panel stays open after you save an idea and shows the new one on top. Below the box, the chosen project's Ideas come first and its Promote stage second, each under a small heading. Every idea is listed with the same Promote, Edit and Delete, Select and Group & Promote as the project page, except dragging to reorder. Promoting first closes the panel and then opens the usual dispatch dialog, and you stay on the current page after dispatching; clicking a promotion in progress opens its session. Requirements in the Promote stage show the same status and session lines as on the project page and leave the panel once split into steps: click a session line or “N to answer” to open that session, the title to open the requirement on the project page, and Clarify to dispatch one.",
  model: {
    label: "From the model table",
    hint: "Matched by step type and difficulty; planning and fallback get a cell each",
    action: "Open model table",
  },
};

type En = typeof en;

const zh: Mirror<En> = {
  station: {
    propose: {
      name: "提出",
      you: "你",
      session: "当场的会话",
      what: "你说要什么，会话追问到清楚，记成一条需求",
    },
    split: {
      name: "拆步骤",
      session: "规划会话",
      what: "等你澄清或还没拆步的需求都留在项目时间轴的{{stage}}段。已敲定的零步需求写{{status}}，打开后点{{button}}来拆步骤、排先后。规划会话这一轮正在写已敲定的需求或它的步骤、还没有步骤开工时，需求留在{{stage}}段写{{detailing}}，点了进那个会话；这一轮结束后进{{develop}}段。段头有等你澄清的事时是警告色的点，只有待细化的需求时是主题主色的点。澄清会话在跑、没停在提问卡或待批准上时，那条需求不算等你，段头是主题主色的点加转圈；会话再发提问卡、或没敲定就停下时，立刻回到警告色。",
    },
    start: {
      name: "开工",
      session: "做这一步的会话",
      what: "领一步，在单独的工作副本里写；用哪个模型照模型表",
    },
    merge: {
      name: "合并",
      session: "同一个会话",
      what: "检查都过了，合进主干",
    },
    deploy: {
      name: "部署",
      you: "你点{{button}}",
      session: "部署会话",
      what: "部署会话跑部署命令（自动）或照部署说明做（手工）。项目页「部署」段顶上是按项目算的一张卡（等你部署、部署中、部署会话等你回话），跟下面整条已合并的需求分开；还留在开发段的需求、零碎修补里有已合并的步时，卡的第二行写有几步、点开是待部署清单。开了自动部署的自动推进还在做时，卡写待自动部署，按钮降成次要的「手动部署」、点了先提醒，待部署也不算进待你处理。不部署的项目没有这一站",
    },
    release: {
      name: "发布",
      you: "你发版",
      what: "照项目的发布方式发版（在「项目数据」页配置）。一步碰到的每个发布目标都打上正式版本号，这一步才算发布完。项目页「发布」段顶上的卡点开是待发布清单，卡上的「发布」派一个发布会话，它先用提问卡跟你确认版本号。等发布不算进待你处理，自动推进也不会替你发布。不发布的项目没有这一站，部署、发布都不做的项目合并就算完",
    },
  },
  optional: "可选",
  trackNote: "不部署的步没有{{deployed}}；不发布的步走到{{live}}为止；两样都不做的步没有{{merged}}，最后一格叫{{done}}",
  aiDrafted:
    "自动立项、自动澄清时 AI 替你定了选项的需求带它，这类会话开着时{{promoting}}{{clarifying}}旁也带；你在规划会话里把 AI 拟定的选项都核对过、重新敲定后去掉。",
  section: {
    flow: "一件事怎么走",
    track: "步骤走过的格",
    model: "用哪个模型",
  },
  step: {
    start: "领一步，从主干分出新分支做",
    resume: "在原来的分支上接着做，带上暂停原因",
    reassign: "合并失败或会话出错没人管，起会话查清再做",
    note: "开工、接手被前置步骤、范围重叠、并行上限或需求没澄清挡住时不出；重派在「待你处理」里。",
  },
  waiting: {
    clarify: "起一个规划会话来问你",
    reply: "跳到停在提问上的会话（做一步的、部署的，或有待答提问卡的规划会话，带「待答 N 题」签）",
    "inbox-respond": "打开跟会话里同一张提问卡（点选或写答复），交了记进计划；没交的草稿留在这台设备上",
    "inbox-done": "你办完了点它，可以留一句备注",
    reassign: "重新起一个会话接着做",
    "stopped-unmerged": "查看步停下的时间。会话仍可用时，可直接打开。",
    deploy: "起一个部署的会话",
    configure: "起一个会话把部署方式配上",
    note: "都在「项目」页各自的项目里，项目上的橙色角标是件数，点按钮就办。",
    digest: "答复或办完的事项进入项目页「需求」顶上的「待消化」。消化前可以修改或撤回。点「消化」，交给规划会话写进计划。",
    discuss: "「答复」「办完」「修改」「撤回」旁边和它们弹窗的底栏有「讨论」：就这一件事起一个规划会话，带上没交的草稿，派出去就跳进会话。会话把结论写进计划后清掉这件事；待办要你确认办完或同意不办才清。会话开着时按钮写「讨论中」「回话」或「前往会话」。",
  },
  sidebar: "Paseo 侧栏「项目」那行的末尾，哪一站有会话在跑或在等你回话，就显示那站的阶段图标和个数：立项与规划、进行中的步、部署中的项目、发布会话（五瓣花）。有会话停在提问卡上或等批准，图标和数变警告橙；那一站没有在跑的，外环不转。鼠标停在图标上（手机上点一下）按项目列出这一站的会话，等你回话的排在最前、标警告橙，点一条就跳进会话（子会话等批准直达子会话）；终端里跑的点了到看板上看那一步或待部署清单。插件里所有转圈跟 Paseo 原生运行环同步转，系统开了减弱动态效果时都不转。在已接入项目的会话里点「项目」，看板直接切到这个会话的项目（手机上直接进它的项目页：返回键回会话，面包屑回项目列表）；不在这样的会话里时保持上次看的项目。行尾的种子图标（桌面是贴着侧栏的气泡，手机是底部抽屉）和命令面板的「想法」打开同一个想法面板，哪一页都能用：顶上一行是选中的项目（也先选这个会话的项目），带小图标和面板里列的条数；点它，下面换成带搜索框的项目列表，照你排的项目顺序、写着各自的条数，点一个换过去（桌面上也能用方向键和回车）；只有一个项目时点不开。这一行右边的图标进这个项目的项目页，列表开着时它是收起列表。记下一条面板不关，新想法出在列表最上面。框下面先是选中项目的「想法」，再是它的「立项」段，各带一行小标题。想法全列在里面，立项、修改、删除、选择、归类立项都跟项目页一样，只是不能拖动排序。点立项先收起面板，再弹平常的派会话确认框，派完留在当前页；点正在立项的条目进那个会话。「立项」段的需求跟项目页一样写状态和会话子行，拆完步骤就离开面板：点会话子行或「待答 N 题」进会话，点标题进项目页这条需求，点「澄清」派会话。",
  model: {
    label: "照模型表",
    hint: "按步骤类型和难度匹配；规划、兜底各设一格",
    action: "去模型表",
  },
};

export default { en, zh };
