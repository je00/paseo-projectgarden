// 项目栏需求行的宽：栏多宽都排两行（名字加顶在右上的按钮；下面条、数、状态字），栏最窄时第二行排得下、带按钮时名字还有地方；
// 按钮不被压窄；会话在跑时按钮写具体在干什么；桌面栏头种子按钮和「规划」隔开、在最窄栏、运行态里不挤掉项目名，手机种子按钮挪到右下角悬浮、三页滚到底让出它；
// 「想法」段里记想法的框外层画边、「记下」不叠在字上，最窄栏里按钮、占位字不截；想法原地改的外扩框字和操作行一点不挪；
// 栏头眉标「项目 · 53/66 需求 · 180 步」在最窄栏里放得下，196 宽的左栏里进度行、活跃底行排得下；想法选择模式的勾选框、把手不占字的宽、段头一行不折；英文最窄栏的标签、想法段头按钮不截字；
// 紧凑时间轴（PROJECT_TIMELINE）的尺寸和三栏栏头齐平、需求行子行的图标槽和立项、澄清、细化的会话子行（自动会话带「AI 拟定」）、「需求」页顶上那排胶囊在最窄栏里排不排得下；部署段入口卡自成一张卡、第二行写来源，待部署只有一个出处。
// 跑法：npm test。
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { DISPATCH_KINDS, PLAN_MODES } from "../shared/board.ts";
import {
  headNameW,
  IDEA_EDIT,
  IDEA_FAB,
  IDEA_PICK,
  IDEA_SAVE,
  IDEA_SHELL,
  ideaReach,
  ideaTextRoom,
  GARDEN_NODE,
  makeStyles,
  otherBarW,
  planButtonW,
  PROJECT_HEAD,
  PROJECT_ROW,
  nodeSpot,
  PROJECT_TIMELINE,
  RAIL,
  RAIL_NODE,
  railInnerW,
  STAGE_RAIL,
  TABS,
  timelineContentW,
  timelineRowW,
} from "../client/style.ts";
import { IDEA_TEXT_BOX } from "../client/ideas-store.ts";
import { deploySource } from "../client/sections.ts";
import { busyActionLabel, planBusyLabel } from "../client/words.ts";
import { CJK, EN, ZH } from "./i18n.mts";

const R = PROJECT_ROW;
const T = PROJECT_TIMELINE;
const N = RAIL_NODE;
const G = GARDEN_NODE;
/** 估的字宽：12 号等宽数字「100/100」约 49；12 号状态字最长的中文「11-28 完成」、英文「Needs details」约 78。 */
const COUNT_W = 49;
const STATUS_W = 78;
/** 13 号按钮最宽的：中文「重派中」三字加左右 6 和边框约 53，英文「Reassigning」约 90。 */
const BUTTON_W = 90;

/** 估的字宽：中日韩字一个字号宽，空格 0.3，其余 0.62。 */
const textW = (text: string, size: number) => [...text].reduce((w, ch) => w + size * (CJK.test(ch) ? 1 : ch === " " ? 0.3 : 0.62), 0);
const colors = new Proxy({}, { get: () => "#ffffff" });
const styles = makeStyles({ colors } as never, false);

describe("项目栏一行的宽", () => {
  test("栏宽扣掉栏边、正文外层留白、轨道没伸进留白的那段和轨卡间距、卡片边、行内留白，才是时间轴卡片里一行能用的宽", () => {
    assert.equal(timelineContentW(R.minW), R.minW - R.columnBorder - 2 * T.padH - (T.railW - T.railBleed) - T.railGap);
    assert.equal(timelineRowW(R.minW), timelineContentW(R.minW) - 2 * (R.cardBorder + T.rowPad));
    assert.equal(timelineRowW(270), 199);
  });

  test("栏最窄时，无按钮行的第二行（条、数、状态字）排得下", () => {
    const need = R.barW + 8 + COUNT_W + R.metaGap + STATUS_W;
    assert.ok(need + 4 <= timelineRowW(R.minW), `${need} 放不进 ${timelineRowW(R.minW)}`);
  });

  test("栏最窄时，带最宽按钮的第一行名字至少留 6 个字（14 号）", () => {
    const title = timelineRowW(R.minW) - BUTTON_W - R.lineGap;
    assert.ok(title >= 6 * 14, `名字只剩 ${title}`);
  });

  test("「AI 拟定」（11 号字、左右 5、边 1）在最窄栏：需求行第二行左边放得下（跟条和数挤不下就折到下面），会话子行的字至少留 4 个字", () => {
    for (const i18n of [ZH, EN]) {
      const tag = textW(i18n.t("common.aiDrafted.label"), 11) + 2 * (5 + 1);
      const row = timelineRowW(R.minW);
      assert.ok(tag <= row - R.metaGap - STATUS_W, `${i18n.lang} 需求行：${tag}`);
      assert.ok(row - styles.subSlot.width - 2 * 6 - tag >= 4 * 13, `${i18n.lang} 会话子行：${tag}`);
    }
  });

  test("名字补的留白让它跟按钮中线齐平", () => {
    assert.equal(R.nameLine + 2 * R.namePad, R.buttonH);
    assert.equal(R.headLine + 2 * R.headPad, R.buttonH);
    assert.equal(styles.buttonText.lineHeight! + 2 * (styles.button.paddingVertical + styles.button.borderWidth), R.buttonH);
    assert.equal(
      styles.busyText.lineHeight! + 2 * (styles.busy.paddingVertical + styles.busy.borderWidth),
      R.buttonH,
    );
  });

  test("样式表用的就是这几个尺寸", () => {
    const used = [styles.groups.padding, styles.card.borderWidth, styles.cardPadded.padding, styles.cardRow.paddingHorizontal, styles.column.borderRightWidth];
    assert.deepEqual(used, [R.groupsPad, R.cardBorder, R.rowPad, R.rowPad, R.columnBorder]);
    assert.deepEqual([styles.seg.padding, styles.seg.gap, styles.segItem.paddingHorizontal], [TABS.inset, TABS.gap, TABS.pad]);
  });
});

describe("紧凑时间轴（PROJECT_TIMELINE）、三栏栏头、子行、顶上胶囊", () => {
  const src = (file: string) => readFileSync(new URL(`../client/${file}`, import.meta.url), "utf8");

  test("尺寸：栏头左右 12（桌面、手机）齐卡片外缘；项目栏收紧轨道、段头、段身、行左右；行内上下、步骤栏「进展」照旧", () => {
    const [s, m] = [styles, makeStyles({ colors } as never, true)];
    const table: [string, unknown[], unknown[]][] = [
      ["栏头左右（桌面、手机）、上下", [s.colHead.paddingHorizontal, m.colHead.paddingHorizontal, s.colHead.paddingTop, s.colHead.paddingBottom], [12, 12, 14, 12]],
      ["跟栏头齐平的外缘", [PROJECT_HEAD.pad, s.groups.padding, s.timeline.paddingHorizontal], [12, 12, 12]],
      ["正文上下、条间；轨道、伸进留白、轨卡间距", [s.timeline.paddingVertical, s.timeline.gap, s.tlRail.width, s.tlItem.marginLeft, s.tlItem.gap], [8, 10, 28, -6, 2]],
      ["段头最矮、上下、左；段身上下、段末", [s.tlHead.minHeight, s.tlHead.paddingVertical, s.tlHead.paddingLeft, s.tlBody.paddingTop, s.tlBody.paddingBottom, s.tlContent.paddingBottom], [32, 2, 4, 2, 8, 2]],
      ["行左右、选中竖条、想法行左右", [s.tlRow.paddingHorizontal, s.tlOnBar.left, s.ideaRow.paddingHorizontal], [10, 3, 10]],
      ["行内上下、行间不收", [s.tlRow.paddingVertical, s.tlRow.gap, s.cardRow.paddingVertical, s.cardRow.gap, s.ideaRow.paddingVertical], [10, 5, 10, 5, 7]],
      ["步骤栏「进展」不动", [s.stageRail.width, s.stageItem.gap, s.stageHead.minHeight, s.stageHead.paddingVertical, s.stageBody.paddingTop, s.stageBody.paddingBottom, s.stageRailTop.height], [18, 10, 38, 5, 4, 14, 13]],
      ["节点中心 = 段头中线；离栏内边还是 20（跟 16 宽的轨道时一样）", [T.railTop + s.tlNodeBox.height / 2, T.padH - T.railBleed + T.railW / 2], [T.headMinH / 2, 20]],
      ["园艺图标：静息 22、在跑外环 28（边 1.7）包 19；外环放得下轨道和段头", [G.rest, G.ring, G.ringW, G.inner, G.ring <= T.railW, G.ring <= T.headMinH, G.inner < G.ring - 2 * G.ringW], [22, 28, 1.7, 19, true, true, true]],
      ["步骤栏的节点：圆点 8、光晕和外环 16、边 1（离圆点 3）；光晕整数定位", [N.dot, N.halo, N.ring, (N.halo - N.dot) / 2 - N.ring, s.stageHalo.left, s.stageHalo.top, s.stageNodeBox.height, s.tlNodeBox.height], [8, 16, 1, 3, 1, -2, 12, 12]],
      ["步骤栏的圆点、光晕，项目栏的园艺图标、外环都是整数坐标、跟节点框同心", [...[N.dot, N.halo].map((d) => [STAGE_RAIL.w, d]), ...[G.rest, G.ring].map((d) => [T.railW, d])].map(([w, d]) => { const o = nodeSpot(w, d); return Number.isInteger(o.left) && Number.isInteger(o.top) && o.left + d / 2 === w / 2 && o.top + d / 2 === N.box / 2; }), Array(4).fill(true)],
      ["子行图标槽 14 × 18、字 18 行高", [s.subSlot.width, s.subSlot.height, R.headLine], [14, 18, 18]],
      ["胶囊行：能折行、项不缩、透明底不画横线、上下 2", [s.otherBar.flexWrap, s.otherItem.flexShrink, "backgroundColor" in s.otherBar, "borderTopWidth" in s.otherBar, s.otherBar.paddingVertical], ["wrap", 0, false, false, 2]],
      ["胶囊（桌面、手机）：行间、高、左右、点字间、字号、行高", [s.otherBar.gap, m.otherBar.gap, s.otherItem.height, m.otherItem.height, s.otherItem.paddingHorizontal, m.otherItem.paddingHorizontal, s.otherItem.gap, m.otherItem.gap, s.otherText.fontSize, m.otherText.fontSize, s.otherCount.fontSize, m.otherCount.fontSize, s.otherText.lineHeight], [4, 7, 28, 30, 7, 10, 4, 5, 12.5, 13, 12.5, 13, 18]],
      ["胶囊全圆角、细边；蓝点 6 见方", [s.otherItem.borderRadius >= s.otherItem.height / 2, s.otherItem.borderWidth, s.otherDot.width, s.otherDot.height], [true, 1, 6, 6]],
    ];
    for (const [what, got, want] of table) assert.deepEqual(got, want, what);
    assert.ok(Math.max(s.stageName.lineHeight, s.miniButton.height) + 2 * T.headPadY <= T.headMinH, "段头放得下段名和小按钮");
  });

  test("源码：时间轴给 tight、行用 tlRow；胶囊行在「需求」页正文最顶上随正文滚、Pane 没有栏底一条，「其他」组没了；子行共用 parts 的 SubLine 顶齐，立项段会话子行替掉右上灰框，部署中转圈进槽；两条时间轴的节点都走 Rail", () => {
    const [project, stages, parts, step] = [src("project.tsx"), src("stages.tsx"), src("parts.tsx"), src("step.tsx")];
    const cut = (text: string, a: string, b?: string) => text.slice(text.indexOf(a), b ? text.indexOf(b) : undefined);
    const cases: [string, string, RegExp, boolean][] = [
      ["TimelineSection 给 tight", cut(project, "function TimelineSection(", "export function ProjectBody("), /<RailSection[\s\S]*\btight\b/, true],
      ["StageSection 不给", cut(stages, "export function StageSection("), /\btight\b/, false],
      ["时间轴里的行不用 cardRow（等你配置那条不在时间轴里）", cut(project, "", "function ConfigureBanner(") + cut(project, "function TimelineSection(") + src("ideas.tsx"), /styles\.cardRow\b/, false],
      ["选中竖条收紧", project, /<OnBar on=\{on\} tight \/>/, true],
      ["胶囊行在「需求」页正文最顶上、提示条和时间轴上面", cut(project, "export function ProjectBody(", "function EarlierButton("), /<View style=\{styles\.timeline\}>\s*<OtherBar project=\{project\} \/>\s*<SyncGroup/, true],
      ["胶囊行只出现一处（不在依赖图、项目数据）", project, /(<OtherBar\b[\s\S]*){2}/, false],
      ["没有「其他」组", project, /common\.group\.other|QuietRow/, false],
      ["Pane 没有栏底固定的一条", cut(parts, "export function Pane("), /\bbottom\b/, false],
      ["SubLine 顶齐、图标进槽、18 行高", cut(parts, "export function SubLine(", "export function SubDot("), /"flex-start"[\s\S]*styles\.subSlot\}>\{icon\}[\s\S]*lineHeight: PROJECT_ROW\.headLine/, true],
      ["SubLine、SubDot 只在 parts 里一份，项目栏、想法段不各写一套", project + src("ideas.tsx"), /function (SubLine|SubDot|HeldTag)\(/, false],
      ["进行中、本轮结束、待部署用 SubLine", cut(project, "function RunningLine(", "function stepsOf("), /(<SubLine[\s\S]*){3}/, true],
      ["会话子行：只在跑时转圈，别的状态照 liveColor 的点和字；点了不冒泡、进会话；读屏分回话、前往", cut(parts, "export function SessionSubLine(", "export function GoButton("),
        /sessionSubLine\(i18n, kind[\s\S]*liveColor\(board\.styles, line\.state\)[\s\S]*stopPropagation\(\);\s*board\.openAgent\(session\.id, line\.state === "wait"\)[\s\S]*line\.spin \? <Spinner \/> : <SubDot color=\{color\} \/>[\s\S]*replyA11y[\s\S]*goA11y[\s\S]*onPress=\{open\}/, true],
      ["SubLine 字后面接不收缩的 tail；自动会话的子行 tail 是「AI 拟定」，点了跟子行一样进会话", cut(parts, "export function SubLine(", "export function GoButton("),
        /\{text\}\s*<\/Text>\s*\{tail\}[\s\S]*tail=\{session\.auto \? <AiDraftedTag on="session"[\s\S]*onPress=\{open\} \/> : null\}/, true],
      ["需求行：AI 拟定的需求第二行条和数后面带标记，左边能折行、不挤状态字", cut(project, "function RowView(", "function BlockedStatus("),
        /req\?\.auto \? \([\s\S]*<AiDraftedTag on="requirement"[\s\S]*left \|\| status \|\| drafted[\s\S]*flexWrap: "wrap"[\s\S]*\{drafted\}/, true],
      ["需求栏：自动会话的规划会话行、AI 拟定的需求栏头右上带标记", src("requirement.tsx"),
        /live\.auto \? <AiDraftedTag on="session"[\s\S]*requirement\.auto \? \(\s*<AiDraftedTag on="requirement"/, true],
      ["需求行：澄清中不放灰框按钮（收件箱照放）、细化中不放按钮，有子行不写状态字、不写还没拆步骤，子行在 Line 下面、进行中上面，讨论子行跟在后面", cut(project, "function RowView(", "function BlockedStatus("),
        /clarifyHolder\(snapshot, row\.project, req\)[\s\S]*waiting && row\.action && !\(sub && row\.action\.id === "clarify"\)[\s\S]*: null;[\s\S]*button \|\| sub[\s\S]*total === 0\) && !sub[\s\S]*<Line[\s\S]*\/>\s*\{sub \? <SessionSubLine kind=\{subKind\} session=\{sub\} \/> : null\}\s*\{talk \? \([\s\S]*?<AskLine[\s\S]*?<SessionSubLine kind="discuss" session=\{talk\.look\} \/>\s*\)\s*\) : null\}\s*\{running\.map/, true],
      ["时间轴需求行不用细化中按钮", project, /DetailingButton/, false],
      ["需求详情零步卡片照旧是细化中按钮", src("requirement.tsx"), /<DetailingButton agentId=\{detailing\} \/>/, true],
      ["候选页待决策行照旧是立项中按钮", src("triage.tsx"), /busyActionLabel\(i18n, "promote"\)/, true],
      ["部署中转圈进槽", cut(project, "function DeployingRow(", "function ConfigureBanner("), /"flex-start"[\s\S]*styles\.subSlot\}>\s*<Spinner tone="teal" \/>/, true],
      ["Rail 转圈用共享 Spinner（16 外环、8 圆点）、垫页面底色", cut(stages, "function Rail(", "export function RailSection("), /surface0[\s\S]*<Spinner[\s\S]*size=\{N\.halo\}[\s\S]*ring=\{N\.halo\}[\s\S]*core=\{N\.dot\}/, true],
      ["Rail 园艺图标垫页面底色：在跑外环 28 包 19、静息 22", cut(stages, "function Rail(", "export function RailSection("), /surface0[\s\S]*"garden" in node[\s\S]*mask\(G\.ring\)[\s\S]*<Spinner tone=\{node\.spin\} size=\{G\.ring\} ring=\{G\.ring\} ringW=\{G\.ringW\}>\s*<GardenGlyph icon=\{node\.garden\} size=\{G\.inner\}[\s\S]*mask\(G\.rest\)[\s\S]*<GardenGlyph icon=\{node\.garden\} size=\{G\.rest\}/, true],
      ["StageSection 只给当前段转，蓝转圆心换运行蓝", cut(stages, "export function StageSection("), /turning = stage\.place === "current" \? spin : null[\s\S]*dot: turning === "blue" \? styles\.p\.info : look\.dot[\s\S]*spin: turning/, true],
      ["项目栏段头照 stageSpin、步骤栏当前段照 stepStageSpin", cut(project, "export function ProjectBody(", "function EarlierButton(") + cut(step, "function StepBody("), /spin=\{stageSpin\([\s\S]*spin=\{stepStageSpin\(/, true],
      ["两处时间轴不自己画转圈", cut(project, "function TimelineSection(", "function EarlierButton(") + cut(step, "function StepBody("), /<Spinner\b/, false],
    ];
    for (const [what, text, re, has] of cases) assert.equal(re.test(text), has, what);
  });

  test("源码：需求行底下的步骤子行点了只开那一步，不冒泡到整行（整行点了到需求、把没钉住的第 4 栏收起，12-08 点步骤自动收起）", () => {
    const project = src("project.tsx");
    const cut = (a: string, b: string) => project.slice(project.indexOf(a), project.indexOf(b));
    assert.match(cut("function ownPress(", "function RunningLine("), /event\.stopPropagation\(\);\s*onPress\(\);/);
    const cases: [string, string, RegExp][] = [
      ["进行中", cut("function RunningLine(", "function QuietLine("), /onPress=\{ownPress\(onPress\)\}/],
      ["本轮结束、会话空闲（单步细化本轮结束也走它）", cut("function QuietLine(", "function DeployLine("), /onPress=\{ownPress\(onPress\)\}/],
      ["待部署", cut("function DeployLine(", "function StepSessionLine("), /event\.stopPropagation\(\);\s*if \(only\)/],
      ["细化中", cut("function StepSessionLine(", "function stepsOf("), /onPress=\{ownPress\(onStep\)\}/],
      ["等你回话", cut("function StepSessionLine(", "function stepsOf("), /const reply = \(event: GestureResponderEvent\) => \{\s*event\.stopPropagation\(\);/],
    ];
    for (const [what, text, re] of cases) assert.match(text, re, what);
  });

  test("源码：单步细化留在原段另起子行（在跑、本轮结束跳步骤，等批、提问卡直达会话），段头算它在跑；步骤列表转圈、可点「细化中」、步名折两行；在跑的都用运行蓝", () => {
    const [project, parts, requirement, overview, step] = ["project.tsx", "parts.tsx", "requirement.tsx", "overview.tsx", "step.tsx"].map(src);
    const cut = (text: string, a: string, b?: string) => text.slice(text.indexOf(a), b ? text.indexOf(b) : undefined);
    const line = cut(project, "function StepSessionLine(", "function stepsOf(");
    const cases: [string, string, RegExp, boolean][] = [
      ["提问卡：待答 N 题 + 细化中：步名，点了进会话", line, /session\.ask !== null[\s\S]*<AskLine ask=\{\{ agent: session\.agent, count: session\.ask[\s\S]*name=\{session\.name\}/, true],
      ["等批：警告色点「等你回话：步名」加「回话」，点了直达会话", line, /session\.state === "wait"[\s\S]*p\.warning[\s\S]*project\.waitOne[\s\S]*<GoButton[\s\S]*wait \/>[\s\S]*onPress=\{reply\}/, true],
      ["本轮结束：成功色点「本轮结束：步名」跳步骤", line, /session\.state === "finished"[\s\S]*<QuietLine[\s\S]*kind: "finished"[\s\S]*onPress=\{onStep\}/, true],
      ["在跑：运行蓝转圈「细化中：步名」跳步骤", line, /<Spinner \/>[\s\S]*project\.detailing[\s\S]*p\.infoText[\s\S]*ownPress\(onStep\)/, true],
      ["需求行、零碎修补行：名下的单步细化子行接在进行中前面；冲这行的提问卡写在第二行、换成步名", cut(project, "function RowView(", "function BlockedStatus("), /stepSessions\(snapshot, row\.project, steps\)[\s\S]*<AskLine ask=\{row\.ask\} name=\{askStep\?\.name\} \/>[\s\S]*\{running\.map[\s\S]*\{detailing\.map\(\(session\) => \([\s\S]*<StepSessionLine/, true],
      ["步骤列表：没开工的步照 stepSession 转圈、步名折两行，在跑给「细化中」，别的给前往会话或回话", cut(requirement, "function StepLine(", "const GO_TO"), /stepSession\(snapshot, project, step\)[\s\S]*const spin = step\.running \|\| session\?\.state === "run"[\s\S]*\{spin \? \([\s\S]*numberOfLines=\{goTo \? 2 : 1\}[\s\S]*session && liveState === "run"[\s\S]*<RunningGoButton[\s\S]*common\.status\.detailing[\s\S]*<GoButton agent=\{goTo\} wait=\{liveState === "wait"\} \/>/, true],
      ["「细化中」小按钮：运行蓝淡底细边，点了不冒泡、进会话", cut(parts, "export function RunningGoButton(", "export function DetailingButton("), /styles\.busy, styles\.busyRun[\s\S]*stopPropagation\(\);\s*board\.openAgent\(agent\.id\)[\s\S]*styles\.busyRunText/, true],
      ["转圈：进行中运行蓝、部署中浅成功色", cut(parts, "export function Spinner(", "export function liveColor("), /tone === "teal" \? styles\.p\.mergedText : styles\.p\.info;/, true],
      ["会话状态字：在跑运行蓝", cut(parts, "export function liveColor(", "export function SubLine("), /state === "run"\) return styles\.p\.infoText/, true],
      ["左栏「进行中 N 步」运行蓝字", cut(parts, "export function ProjectActiveLines(", "export function Badge("), /<Spinner \/>\s*<Text[^>]*color: styles\.p\.infoText/, true],
      ["项目栏「进行中：步名」运行蓝字", cut(project, "function RunningLine(", "function QuietLine("), /color=\{styles\.p\.infoText\}/, true],
      ["图标条运行点运行蓝", cut(overview, "function RailIcon(", "const waiting = project.waiting_count"), /cell === "light" \? styles\.p\.info :/, true],
      ["步骤详情「现在」进行中运行蓝", cut(step, "function NowBlock(", "const prerequisites"), /blue: styles\.p\.infoText/, true],
    ];
    for (const [what, text, re, has] of cases) assert.equal(re.test(text), has, what);
  });

  test("顶上胶囊（最窄栏）：中文三项带双蓝点、两位数一行放得下，英文放不下就折行、每项单独放得下；手机 390 宽中文也一行；改叫「待跟进」", () => {
    const item = (st: typeof styles, name: string, dot: boolean) => {
      const o = st.otherItem;
      return (dot ? st.otherDot.width + o.gap : 0) + textW(name, st.otherText.fontSize) + o.gap + textW("99", st.otherCount.fontSize) + 2 * (o.paddingHorizontal + o.borderWidth);
    };
    // 「候选」有待决策、「待跟进」都亮蓝点，「待消化」不亮
    const row = (st: typeof styles, i18n: typeof ZH) =>
      [i18n.t("common.noun.candidates"), i18n.t("common.noun.nonurgent"), i18n.t("common.noun.resolved")].map((n, i) => item(st, n, i < 2));
    const room = otherBarW(R.minW);
    assert.equal(room, R.minW - R.columnBorder - 2 * T.padH);
    const zh = row(styles, ZH).reduce((a, b) => a + b) + 2 * styles.otherBar.gap;
    assert.ok(zh <= room, `中文一行要 ${zh}，只有 ${room}`);
    assert.ok(row(styles, EN).every((w) => w <= room));
    const m = makeStyles({ colors } as never, true);
    const zhPhone = row(m, ZH).reduce((a, b) => a + b) + 2 * m.otherBar.gap;
    assert.ok(zhPhone <= otherBarW(390), `手机中文一行要 ${zhPhone}，只有 ${otherBarW(390)}`);
    assert.deepEqual([ZH.t("common.noun.nonurgent"), EN.t("common.noun.nonurgent")], ["待跟进", "Follow-ups"]);
  });

  test("胶囊三态：中性浅底细边灰字；要你看的主色淡底细边主色数；开着的深一档淡底实主色边主色字；悬停中性灰、要你看的深一档淡底；「待跟进」总亮、「待消化」不亮", () => {
    const named = new Proxy({}, { get: (_, k) => (k === "surface0" ? "#ffffff" : String(k)) });
    const s = makeStyles({ colors: named } as never, false);
    const p = s.p;
    const table: [string, unknown[], unknown[]][] = [
      ["中性", [s.otherItem.backgroundColor, s.otherItem.borderColor, s.otherText.color, s.otherCount.color, s.otherCount.fontWeight], ["surface1", "border", p.mutedStrong, "foreground", "600"]],
      ["要你看的", [s.otherItemAttn.backgroundColor, s.otherItemAttn.borderColor, s.otherDot.backgroundColor, s.otherTextAttn.color, s.otherTextAttn.fontWeight, s.otherCountAttn.color, s.otherCountAttn.fontWeight], [p.accentTint, p.accentBorder, p.accent, "foreground", "500", p.accentText, "700"]],
      ["开着的", [s.otherItemOn.backgroundColor, s.otherItemOn.borderColor, s.otherTextOn.color, s.otherTextOn.fontWeight, s.otherCountOn.color, s.otherCountOn.fontWeight], [p.accentTintHover, p.accent, p.accentText, "600", p.accentText, "700"]],
      ["悬停", [s.outlineHover.backgroundColor, s.otherItemAttnHover.backgroundColor], ["surface2", p.accentTintHover]],
    ];
    for (const [what, got, want] of table) assert.deepEqual(got, want, what);
    const project = readFileSync(new URL("../client/project.tsx", import.meta.url), "utf8");
    const bar = project.slice(project.indexOf("function OtherBar("), project.indexOf("function OtherItem("));
    assert.match(bar, /CANDIDATE_STEPS[\s\S]*attention: triage\.needsDecision\.length > 0[\s\S]*NONURGENT[^\n]*attention: true[\s\S]*RESOLVED[^\n]*attention: false/);
    const one = project.slice(project.indexOf("function OtherItem("));
    assert.match(one, /on \? styles\.otherItemOn : hovered \? \(attention \? styles\.otherItemAttnHover : styles\.outlineHover\) : null/);
  });
});

describe("按钮", () => {
  test("按钮、进行中的框都不缩", () => {
    assert.equal(styles.button.flexShrink, 0);
    assert.equal(styles.busy.flexShrink, 0);
  });

  test("会话在跑时按钮写具体在干什么，每种都有", () => {
    for (const kind of DISPATCH_KINDS) {
      const label = busyActionLabel(ZH, kind);
      assert.match(label, /中$/, `${kind} → ${label}`);
      assert.notEqual(label, "进行中", `${kind} 还是笼统的进行中`);
      assert.notEqual(busyActionLabel(EN, kind), busyActionLabel(EN, null), `${kind} 英文还是笼统的`);
    }
    assert.deepEqual((["clarify", "reassign", "deploy"] as const).map((kind) => busyActionLabel(ZH, kind)), ["澄清中", "重派中", "部署中"]);
  });

  test("ActionButton 用它，DeployingButton 能跳会话时还写笼统的「进行中」", () => {
    const parts = readFileSync(new URL("../client/parts.tsx", import.meta.url), "utf8");
    const action = parts.slice(parts.indexOf("export function ActionButton("), parts.indexOf("export function DeployingButton("));
    assert.match(action, /busyActionLabel\(i18n, kind\)/);
    const deploying = parts.slice(parts.indexOf("export function DeployingButton("), parts.indexOf("export function WaitingCard("));
    assert.match(deploying, /busyActionLabel\(i18n, null\)/);
    assert.equal(busyActionLabel(ZH, null), "进行中");
  });

  test("自动推进接管部署时 ActionButton 的部署换成次要描边「手动部署」，中英文都有", () => {
    const parts = readFileSync(new URL("../client/parts.tsx", import.meta.url), "utf8");
    const action = parts.slice(parts.indexOf("export function ActionButton("), parts.indexOf("export function DiscussButton("));
    assert.match(action, /kind === "deploy" && Boolean\(advanceAutoDeploy\(snapshot, project\)\)[\s\S]*manual \? styles\.buttonPlain [\s\S]*manual \? styles\.buttonPlainText [\s\S]*common\.action\.manualDeploy/);
    assert.deepEqual([ZH, EN].map((i18n) => i18n.t("common.action.manualDeploy")), ["手动部署", "Manual deploy"]);
  });
});

describe("统一两行的排法（project.tsx Line）", () => {
  const source = readFileSync(new URL("../client/project.tsx", import.meta.url), "utf8");
  const line = source.slice(source.indexOf("function Line("), source.indexOf("function RowView("));

  test("第一行名字、按钮，按钮顶齐；名字那格能缩；第二行在第一行收口之后", () => {
    assert.match(line, /alignItems: "flex-start"/);
    assert.match(line, /minWidth: 0/);
    const first = line.indexOf("{first}");
    const button = line.indexOf("{button}");
    const second = line.indexOf("{second");
    assert.ok(first >= 0 && button > first && second > button, "先名字、按钮，再第二行");
    assert.match(line.slice(button, second), /<\/View>/, "按钮那行收口之后才放第二行");
  });
});

describe("项目栏栏头（最窄栏）", () => {
  // 原来托管计划仓的项目标题行右边挤着 12 号「计划同步」和最宽的「100/100」
  const before = (i18n: typeof ZH) => headNameW(R.minW, textW(i18n.t("nav.settings.sync"), 12) + PROJECT_HEAD.gap + COUNT_W);
  const project = readFileSync(new URL("../client/project.tsx", import.meta.url), "utf8");

  test("桌面种子按钮加「规划」，中英文：空闲时项目名剩的宽不比原来少；三种运行态中文也放得下 5 个 18 号字，英文 6 个 18 号字母", () => {
    for (const i18n of [ZH, EN])
      for (const mode of [null, ...PLAN_MODES]) {
        const label = mode ? planBusyLabel(i18n, mode) : i18n.t("common.action.plan");
        const plan = planButtonW(textW(label, styles.miniButtonText.fontSize), mode !== null);
        const name = headNameW(R.minW, PROJECT_HEAD.bulb + PROJECT_HEAD.bulbGap + plan);
        const least = mode === null ? before(i18n) : i18n === EN ? textW("abcdef", 18) : 5 * 18;
        assert.ok(name >= least, `${label}：项目名剩 ${name}，至少要 ${least}`);
      }
  });

  test("运行态按场景写，认不出场景写「规划中」", () => {
    const words = (i18n: typeof ZH) => [null, ...PLAN_MODES].map((mode) => planBusyLabel(i18n, mode));
    assert.deepEqual(words(ZH), ["规划中", "规划中", "自动整理中", "自动推进中"]);
    assert.deepEqual(words(EN), ["Planning", "Planning", "Organizing", "Advancing"]);
  });

  test("种子按钮跟「规划」隔 6（原来 2 太近、手机上常按错），点按范围不往右伸进空隙", () => {
    assert.ok(PROJECT_HEAD.bulbGap >= 6 && PROJECT_HEAD.bulb >= 22);
    const ideas = readFileSync(new URL("../client/ideas.tsx", import.meta.url), "utf8");
    const bulb = ideas.slice(ideas.indexOf("export function HeadIdeaButton("), ideas.indexOf("export function IdeaPopLayer("));
    assert.match(bulb, /hitSlop=\{\{ top: 4, bottom: 4, left: 4, right: 0 \}\}/);
  });

  test("手机栏头右边只有「规划」，种子按钮在三个标签页右下角悬浮（主色实心正圆套柔光环），滚到底多留到光环顶；手机别的页没有", () => {
    assert.match(
      project,
      /right=\{\s*compact \? \(\s*<PlanButton project=\{project\} \/>\s*\) : \(\s*<View ref=\{headRight\}/,
    );
    assert.match(project, /const bottomPad = compact \? IDEA_FAB\.room : undefined;/);
    assert.match(project, /<GraphPane [^>]*bottomPad=\{bottomPad\} \/>/);
    assert.match(project, /<Pane head=\{head\} [^>]*bottomPad=\{bottomPad\}>/);
    assert.match(project, /if \(!compact\) return pane;\s*return \(\s*<View style=\{styles\.fill\}>\s*\{pane\}\s*<ProjectIdeaFab project=\{project\} \/>/);
    const graph = readFileSync(new URL("../client/graph.tsx", import.meta.url), "utf8");
    assert.equal(graph.match(/<Pane head=\{head\}[^>]*bottomPad=\{bottomPad\}/g)?.length, 2, "依赖图两种画法都透传");
    const memory = readFileSync(new URL("../client/memory.tsx", import.meta.url), "utf8");
    assert.match(memory, /bottomPad = 12,[\s\S]*contentContainerStyle=\{horizontal \? null : \{ flexGrow: 1, paddingBottom: bottomPad \}\}/);
    const f = IDEA_FAB;
    assert.deepEqual([f.size, f.icon, f.halo, f.right, f.bottom, f.room], [52, 22, 4, 16, 24, 80]);
    assert.ok(f.room >= f.bottom + f.size + f.halo, "末行露在按钮和柔光环上面");
    const [halo, fab] = [styles.ideaFabHalo, styles.ideaFab];
    assert.deepEqual(
      [halo.position, halo.right, halo.bottom, halo.width, halo.height, halo.borderRadius, halo.alignItems, halo.justifyContent],
      ["absolute", 12, 20, 60, 60, 999, "center", "center"],
      "柔光环居中包住按钮，实心圆仍落在离右 16、离底 24",
    );
    assert.deepEqual([fab.width, fab.height, fab.borderRadius, "position" in fab, "borderWidth" in fab], [52, 52, 999, false, false]);
    const ideas = readFileSync(new URL("../client/ideas.tsx", import.meta.url), "utf8");
    const fabCode = ideas.slice(ideas.indexOf("export function ProjectIdeaFab("), ideas.indexOf("export function HeadIdeaButton("));
    assert.match(
      fabCode,
      /<View style=\{styles\.ideaFabHalo\}>\s*<Pressable[\s\S]*?hitSlop=\{IDEA_FAB\.halo\}\s*style=\{\(\{ pressed \}\) => \[styles\.ideaFab, pressed \? styles\.ideaFabPressed : null\]\}/,
      "外层柔光环、里面实心按钮，不叠 float",
    );
    assert.match(fabCode, /<GardenGlyph icon="seed" size=\{IDEA_FAB\.icon\} color=\{styles\.p\.accentForeground\} \/>/);
    const screens = readFileSync(new URL("../client/screens.tsx", import.meta.url), "utf8");
    assert.doesNotMatch(screens, /ProjectIdeaFab/, "总览、待你处理、需求、步骤页不画");
  });

  test("按钮不缩、不折行，尺寸照 PROJECT_HEAD；种子按钮在「规划」左边、跟它并成不缩的一块；三个标签共用一个栏头", () => {
    const h = PROJECT_HEAD;
    assert.deepEqual(
      [styles.miniButton.flexShrink, styles.miniButton.paddingHorizontal, styles.miniButton.borderWidth, styles.colTitleRow.gap, styles.colHead.paddingHorizontal, styles.planDot.width, styles.planBusy.gap],
      [0, h.buttonPad, h.buttonBorder, h.gap, h.pad, h.dot, h.dotGap],
    );
    assert.deepEqual([styles.headBulb.width, styles.headRight.gap, styles.headRight.flexShrink], [h.bulb, h.bulbGap, 0]);
    const button = project.slice(project.indexOf("function PlanButton("), project.indexOf("function RunningLine("));
    assert.equal(button.match(/numberOfLines=\{1\}/g)?.length, 2);
    assert.match(
      project,
      /<View ref=\{headRight\} collapsable=\{false\} style=\{styles\.headRight\}>\s*<HeadIdeaButton project=\{project\} tab=\{tab\} anchor=\{headRight\} column=\{headBox\} \/>\s*<PlanButton project=\{project\} \/>\s*<\/View>\s*\)\s*\}[\s\S]*GraphPane project=\{project\} head=\{head\}[\s\S]*head=\{head\}/,
    );
  });
});

describe("英文最窄项目栏不截字", () => {
  /**
   * Chrome 实测系统字的宽（canvas measureText，字重照样式）：标签 14 号，[选中 600, 没选 400]，「Requirements」带两位数；
   * 段头「Ideas」14 号 600、条数 13 号 400；小按钮和「Done」12.5 号，平时 600、进行中 500。换了英文词先实测再改这张表。
   */
  const MEASURED: Record<string, number | [number, number]> = {
    "Requirements  99": [119.3, 114.1], Graph: [41.2, 39.5], Data: [31.4, 30.1],
    Ideas: 36.5, "9": 8.2, "99": 16.4, Select: 38.6, Group: 37.5, Grouping: 55.2, Promote: 52.0,
    "Promote 1": 61.4, "Promote 99": 71.9, Done: 31.8,
  };
  const w = (label: string, on = true) => [MEASURED[label] ?? assert.fail(`没实测过「${label}」`)].flat()[on ? 0 : 1]!;
  const button = (label: string) => w(label) + 2 * (PROJECT_HEAD.buttonPad + PROJECT_HEAD.buttonBorder);

  test("栏头三个标签：哪一格选中都放得下整个词", () => {
    const labels = [`${EN.t("project.reqsTab")}  99`, EN.t("graph.tab"), EN.t("project.dataTab")];
    const room = R.minW - R.columnBorder - 2 * PROJECT_HEAD.pad - 2 * TABS.inset - 2 * TABS.gap - 3 * 2 * TABS.fitPad;
    for (const on of labels) {
      const need = labels.reduce((sum, l) => sum + w(l, l === on), 0);
      assert.ok(need + 5 <= room, `选中「${on}」：要 ${need}，只有 ${room}`);
    }
  });

  /** 最窄栏「想法」段头能放按钮的宽：段名、条数、右端一组（styles.headEnd，marginLeft auto 推到右边，不另放撑开的空格）相邻隔一个 gap；平时右端组里按钮跟折叠箭头（14）再隔一个 gap。 */
  const head = timelineContentW(R.minW) - T.headPadL;
  const ideasRoom = (name: number, count: number, fold: boolean) =>
    head - name - count - 2 * styles.tlHead.gap - (fold ? 14 + styles.headEnd.gap : 0);

  test("「想法」段头：平时「Select」「Group」一行放得下；进行中、单条立项放不下就整块折行靠右，每个按钮都不截字", () => {
    const room = ideasRoom(w(EN.t("project.stage.ideas")), w("9"), true);
    const [group, busy, promote] = [EN.t("common.action.group"), busyActionLabel(EN, "group"), EN.t("common.action.promote")];
    const idle = button(EN.t("ideas.select")) + styles.ideasHead.gap + button(group);
    assert.ok(idle <= room, `平时一行要 ${idle}，只有 ${room}`);
    for (const label of [busy, promote]) assert.ok(button(label) <= room, `「${label}」单独一行也放不下`);
    const h = styles.ideasHead;
    assert.deepEqual([h.flexWrap, h.justifyContent, h.flexShrink, h.minWidth], ["wrap", "flex-end", 1, 0]);
    const e = styles.headEnd;
    assert.deepEqual([e.marginLeft, e.gap, e.flexShrink, e.minWidth], ["auto", styles.tlHead.gap, 1, 0], "右端一组能缩，平时的按钮组才折得了行");
    const ideas = readFileSync(new URL("../client/ideas.tsx", import.meta.url), "utf8");
    assert.equal(ideas.match(/<View style=\{styles\.ideasHead\}>/g)?.length, 1, "只有平时的按钮组折行");
  });

  test("段头不放撑开的空格：右端一组（摘要、按钮、箭头）靠 headEnd 推到右边，什么都没有时不画；两种段头间距一样", () => {
    const stages = readFileSync(new URL("../client/stages.tsx", import.meta.url), "utf8");
    const rail = stages.slice(stages.indexOf("export function RailSection("), stages.indexOf("export function StageSection("));
    assert.doesNotMatch(rail, /flex: 1 \}\} \/>/, "段头里还有撑开的空格");
    assert.match(rail, /\{end \? \(\s*<View style=\{styles\.headEnd\}>/);
    assert.equal(styles.stageHead.gap, styles.headEnd.gap);
  });

  test("选择模式段头（最窄栏，中英文）：0、1、99 条勾中，想法 99 条时「立项 N」「完成」一行放得下、不折不缩，段头高恒为 headMinH", () => {
    const zh = (text: string, size = 12.5) => textW(text, size);
    const langs = [
      { lang: "zh", name: zh(ZH.t("project.stage.ideas"), 14), count: textW("99", styles.groupCount.fontSize), text: zh, i18n: ZH },
      { lang: "en", name: w(EN.t("project.stage.ideas")), count: w("99"), text: (t: string) => w(t), i18n: EN },
    ];
    for (const { lang, name, count, text, i18n } of langs) {
      const room = ideasRoom(name, count, false);
      for (const picked of [0, 1, 99]) {
        const label = picked ? i18n.t("ideas.promotePicked", { count: picked }) : i18n.t("common.action.promote");
        const need = text(label) + 2 * (PROJECT_HEAD.buttonPad + PROJECT_HEAD.buttonBorder) + styles.selectHead.gap +
          text(i18n.t("ideas.finish")) + 2 * styles.barText.paddingHorizontal;
        assert.ok(need <= room, `${lang} 勾 ${picked} 条：要 ${need}，只有 ${room}`);
      }
    }
    assert.equal(EN.t("ideas.promotePicked", { count: 3 }), "Promote 3");
    assert.equal(ZH.t("ideas.promotePicked", { count: 3 }), "立项 3");
    const h = styles.selectHead;
    assert.deepEqual([h.flexDirection, h.flexWrap, h.alignItems, h.gap, h.flexShrink], ["row", "nowrap", "center", 6, 0]);
    const tallest = Math.max(styles.stageName.lineHeight, styles.miniButton.height, styles.barText.height);
    assert.ok(tallest + 2 * T.headPadY <= T.headMinH, "一行的段头就是 headMinH 高");
    const ideas = readFileSync(new URL("../client/ideas.tsx", import.meta.url), "utf8");
    const select = ideas.slice(ideas.indexOf("function SelectHead("), ideas.indexOf("type Tip ="));
    assert.match(select, /<View style=\{styles\.selectHead\}>/);
    assert.doesNotMatch(select, /selectCount|ideas\.selected/, "还单独写已选几条");
    assert.match(select, /a11y=\{picked\.length \? i18n\.t\("ideas\.promotePickedLabel"/, "读屏名报出已选几条");
  });

  test("源码：想法选择模式里不画折叠箭头、点段头不折，退出就恢复", () => {
    const project = readFileSync(new URL("../client/project.tsx", import.meta.url), "utf8");
    assert.match(project, /foldable=\{!\(stage === "ideas" && selecting\)\}/);
    assert.match(project, /onToggle=\{empty \|\| !foldable \? undefined : \(\) => setOpen\(!open\)\}/);
  });
});

describe("想法选择模式：勾选框、把手不占字的宽", () => {
  test("行跟平时一样排；宽屏、窄屏勾选框都画在轨道列里（轨道正好放下整个框）、中线对轨道中线和字的第一行，落在按得到的那块里；把手看得见的在右留白里，按得到的不窄于 32", () => {
    for (const compact of [false, true]) {
      const s = makeStyles({ colors } as never, compact);
      // 横向都从卡片外缘（平时那张卡片的左边）量：轨道左边在往左 railW + railGap 处，列表、每行、按得到的那块从列表左边起
      const railLeft = -(T.railW + T.railGap);
      const list = s.ideaList.marginLeft;
      assert.deepEqual(
        [list + s.ideaListCard.left, list + s.ideaReach.paddingLeft, list + s.ideaRule.marginLeft, list + s.ideaLift.left],
        [0, R.cardBorder, R.cardBorder, R.cardBorder],
        "卡片照平时的位置画；字、分隔线、拎起来的底从卡片边以内起",
      );
      assert.deepEqual([s.ideaList.paddingRight, s.ideaList.paddingVertical, s.ideaReach.paddingLeft], [R.cardBorder, R.cardBorder, ideaReach()]);
      const check = list + s.ideaCheck.left;
      assert.equal(check + IDEA_PICK.check / 2, railLeft + T.railW / 2, `compact=${compact}`);
      assert.ok(check >= railLeft && check + IDEA_PICK.check <= railLeft + T.railW);
      assert.ok(s.ideaCheck.left >= 0 && s.ideaCheck.left + IDEA_PICK.check <= s.ideaReach.paddingLeft, "勾选框在按得到的那块里，原生端点得到");
      assert.deepEqual(
        [s.ideaRow.paddingVertical, s.ideaText.paddingVertical, s.text.lineHeight, s.ideaRow.paddingHorizontal],
        [IDEA_PICK.rowPadV, IDEA_PICK.textPadV, IDEA_PICK.line, T.rowPad],
      );
      assert.equal(s.ideaCheck.top + IDEA_PICK.check / 2, IDEA_PICK.rowPadV + IDEA_PICK.textPadV + IDEA_PICK.line / 2);
      assert.deepEqual([s.ideaCheck.position, s.ideaTool.position, s.ideaTool.right, s.ideaTool.top], ["absolute", "absolute", 0, 0]);
      assert.equal(s.ideaGrip.width, T.rowPad, "≡ 在右边留白那一格里居中");
      assert.ok(IDEA_PICK.hitW >= 32);
      assert.equal(IDEA_PICK.hitH, 2 * (IDEA_PICK.rowPadV + IDEA_PICK.textPadV) + IDEA_PICK.line, "跟一行高的字一样高");
    }
  });
});

describe("想法原地改：外扩的输入框，进出修改字和操作行一点不挪", () => {
  test("框是页面底色、主题色细边；字离行左右、行顶跟点开时一样（边加内边距正好被外扩抵掉），字到操作行点开时、修改中都隔 7，整行一样高", () => {
    for (const compact of [false, true]) {
      const s = makeStyles({ colors } as never, compact);
      const [edit, row, text, acts] = [s.ideaEditBox, s.ideaRow, s.ideaText, s.ideaActs];
      assert.deepEqual([edit.borderWidth, edit.borderRadius, edit.backgroundColor, edit.borderColor], [IDEA_EDIT.border, 6, "#ffffff", "#ffffff"]);
      // 横向：字离行的左右边
      const shown = row.paddingHorizontal;
      const editing = row.paddingHorizontal + edit.marginHorizontal + edit.borderWidth + edit.paddingHorizontal;
      assert.equal(editing, shown, "字左右不挪、一样宽、折行不变");
      // 纵向：字顶离行顶、字底到操作行顶
      assert.equal(row.paddingVertical + edit.marginTop + edit.borderWidth + edit.paddingVertical, row.paddingVertical + text.paddingVertical, "字顶不挪");
      const gapShown = text.paddingVertical + acts.marginTop;
      const gapEditing = edit.paddingVertical + edit.borderWidth + edit.marginBottom + s.ideaActsFlush.marginTop;
      assert.deepEqual([gapShown, gapEditing], [IDEA_EDIT.actsGap, IDEA_EDIT.actsGap], "操作行不挪、整行一样高");
      assert.ok(edit.marginBottom > 0, "框底跟操作行之间留着空");
      assert.equal(edit.marginHorizontal, -(IDEA_EDIT.border + IDEA_EDIT.padH), "往四周的留白里外扩");
      assert.ok(-edit.marginHorizontal <= row.paddingHorizontal && -edit.marginTop <= row.paddingVertical, "外扩不出行");
    }
    const ideas = readFileSync(new URL("../client/ideas.tsx", import.meta.url), "utf8");
    const edit = ideas.slice(ideas.indexOf("function IdeaEdit("), ideas.indexOf("// ---------- 段头"));
    assert.match(edit, /<View style=\{styles\.ideaEditBox\}>\s*<TextInput/);
    assert.match(edit, /<ActRow flush>/);
    assert.doesNotMatch(ideas, /ideaEditing/, "不再是淡蓝底");
  });
});

describe("「想法」段里记想法的框（最窄栏）", () => {
  const shell = styles.ideaShell;
  const [row, below, input] = [styles.ideaShellRow, styles.ideaShellBelow, styles.ideaInput];

  test("外层画边、圆角、页面底色和留白，字那一格零边框零内边距透明、1 到 5 行纯字高；一行时整框 38 高、「记下」上下居中，按钮不缩、不折行", () => {
    assert.deepEqual([shell.borderWidth, shell.borderRadius, shell.paddingHorizontal, styles.ideaShellOn.borderColor], [IDEA_SHELL.border, 8, IDEA_SHELL.padL, "#ffffff"]);
    assert.deepEqual([input.padding, input.borderWidth, input.backgroundColor, input.lineHeight], [0, 0, "transparent", IDEA_TEXT_BOX.min]);
    assert.equal(IDEA_TEXT_BOX.max, 5 * input.lineHeight);
    assert.deepEqual([row.flexDirection, row.alignItems, row.paddingRight, row.gap], ["row", "center", IDEA_SHELL.padR, IDEA_SHELL.gap]);
    assert.equal(row.minHeight, 38);
    assert.equal(2 * (shell.borderWidth + row.paddingVertical) + IDEA_SAVE.h, 38, "按钮上下各隔 padV");
    assert.ok(IDEA_TEXT_BOX.min <= IDEA_SAVE.h, "一行字不比按钮高，框不长");
    assert.deepEqual([below.flexDirection, below.paddingTop, below.paddingBottom, below.gap], ["column", IDEA_SHELL.belowTop, IDEA_SHELL.belowBottom, IDEA_SHELL.belowGap]);
    assert.ok(IDEA_SHELL.belowTop >= 8, "滚动的字跟上边隔着留白");
    assert.deepEqual([styles.ideaSave.height, styles.ideaSave.paddingHorizontal, styles.ideaSave.flexShrink], [IDEA_SAVE.h, IDEA_SAVE.pad, 0]);
    assert.deepEqual([styles.ideaFoot.flexDirection, styles.ideaFoot.justifyContent], ["row", "flex-end"]);
  });

  test("「记下」不叠在字上（不绝对定位），字那一格是外层第一个孩子、只换外层方向不重挂；只在一行排时伸满；点外层留白聚焦", () => {
    const ideas = readFileSync(new URL("../client/ideas.tsx", import.meta.url), "utf8");
    const box = ideas.slice(ideas.indexOf("function IdeaBox("), ideas.indexOf("function addIdea("));
    assert.doesNotMatch(box, /ideaSaveIn|position: "absolute"|inboxInput/);
    assert.match(
      box,
      /onPress=\{\(\) => ref\.current\?\.focus\(\)\}[\s\S]*style=\{\[styles\.ideaShell, below \? styles\.ideaShellBelow : styles\.ideaShellRow, focused \? styles\.ideaShellOn : null, TEXT_CURSOR\]\}\s*>\s*<TextInput/,
    );
    assert.match(box, /style=\{\[styles\.ideaInput, below \? \{ height: box\.height \} : \{ flex: 1, minWidth: 0, height: box\.height \}\]\}/);
    assert.match(box, /<View style=\{styles\.ideaFoot\}>[\s\S]*accessibilityRole="button"/);
    assert.match(box, /useBoxHeight\(ref, value, IDEA_TEXT_BOX, IDEA_TEXT_FIT\)/);
  });

  test("中英文：270 宽的栏里按钮放得下整个词，字那一格还放得下整句占位字", () => {
    // 框在时间轴段身里：去掉时间轴左右留白、轨道和轨道跟正文的间距
    const inner = timelineContentW(R.minW);
    for (const i18n of [ZH, EN]) {
      const save = textW(i18n.t("ideas.save"), styles.ideaSaveText.fontSize) + 2 * IDEA_SAVE.pad;
      const text = ideaTextRoom(inner, Math.ceil(save));
      const placeholder = textW(i18n.t("ideas.placeholder"), input.fontSize);
      assert.ok(save < inner / 3, `按钮 ${save} 占了太多`);
      assert.ok(text >= placeholder + 20, `${i18n.t("ideas.placeholder")}：字那一格 ${text}，占位字 ${placeholder}`);
    }
  });
});

describe("项目进度：栏头眉标（最窄栏）、左栏（196 宽）", () => {
  const parts = readFileSync(new URL("../client/parts.tsx", import.meta.url), "utf8");
  const head = parts.slice(parts.indexOf("export function ProjectHeadProgress("), parts.indexOf("export function ProjectProgressRow("));
  /** 最宽的数：100/100 需求、999 步。 */
  const widest = (i18n: typeof ZH) => ({
    main: i18n.t("sections.progress.reqs", { done: 100, count: 100 }),
    sub: i18n.t("sections.progress.steps", { count: 999 }),
  });

  test("中文最窄栏眉标整句放得下（右端照旧「计划同步」）；英文至少放得下需求主数，只缩步数", () => {
    const inner = R.minW - R.columnBorder - 2 * PROJECT_HEAD.pad;
    const sep = 2 * styles.eyebrowLead.gap + textW("·", styles.eyebrowSep.fontSize);
    for (const i18n of [ZH, EN]) {
      const { main, sub } = widest(i18n);
      const lead = textW(i18n.t("common.noun.project"), styles.eyebrow.fontSize) + sep + textW(main, styles.headNum.fontSize);
      const right = styles.eyebrowRow.gap + textW(i18n.t("nav.settings.sync"), styles.small.fontSize);
      const full = lead + sep + textW(sub, styles.eyebrow.fontSize) + right;
      assert.ok(lead + right <= inner, `${main}：主数 ${lead + right} 超过 ${inner}`);
      if (i18n === ZH) assert.ok(full <= inner, `${main} · ${sub}：整句 ${full} 超过 ${inner}`);
    }
    assert.equal(styles.headNum.lineHeight, styles.eyebrow.lineHeight, "主数不撑高眉标行");
    assert.match(head, /styles\.headNum : styles\.eyebrow, \{ flexShrink: 0 \}/, "主数不缩");
    assert.match(head, /styles\.eyebrow, \{ flexShrink: 1/, "步数能缩");
  });

  test("左栏 196 宽：进度行（条至少 40 加最宽的数）、还没有需求、活跃底行（转圈加最长的一句）都放得下", () => {
    assert.equal(RAIL.openW, 196);
    const inner = railInnerW();
    assert.equal(inner, 196 - R.columnBorder - 2 * (RAIL.pad + R.cardBorder + RAIL.rowPad));
    assert.ok(40 + 8 + textW("100/100", styles.headNum.fontSize) <= inner);
    for (const i18n of [ZH, EN]) {
      assert.ok(textW(i18n.t("sections.head.none"), styles.small.fontSize) <= inner, i18n.t("sections.head.none"));
      // 一个项目同时在跑的步受并行上限管，是个位数
      for (const line of [i18n.t("parts.active.running", { count: 9 }), i18n.t("common.status.deploying")])
        assert.ok(14 + 6 + textW(line, 12) <= inner, `${line} 放不下 ${inner}`);
    }
  });
});

describe("部署段：入口卡自成一张卡、第二行写来源（最窄栏）；待部署只有一个出处", () => {
  const src = (file: string) => readFileSync(new URL(`../client/${file}`, import.meta.url), "utf8");
  const cut = (text: string, a: string, b: string) => text.slice(text.indexOf(a), text.indexOf(b));
  const project = src("project.tsx");

  test("最窄栏：第二行两块（几步在哪段 ·、待部署清单 ›）中英文各自放得下，外层能折行、只在块间折", () => {
    const room = timelineRowW(R.minW);
    for (const i18n of [ZH, EN])
      for (const [outside, stages] of [[99, ["develop"]], [99, ["promote"]], [199, ["develop"]], [199, ["deliver"]]] as const)
        for (const block of deploySource(i18n, { total: 199, outside, outside_stages: [...stages] })!)
          assert.ok(textW(block, styles.muted.fontSize) <= room, `「${block}」放不进 ${room}`);
    assert.match(cut(project, "function DeploySourceLine(", "function DeployRowFrame("), /flexWrap: "wrap"[\s\S]*parts\.map[\s\S]*<Text[\s\S]*flexShrink: 1, minWidth: 0/);
  });

  test("源码：部署段返回两张卡（入口卡、整条已合并需求），没有哪样不画那张；等你部署、部署中都把同一个函数的结果放进 second、读屏也念", () => {
    assert.match(
      cut(project, "export function ProjectBody(", "function EarlierButton("),
      /stage === "deploy" \|\| stage === "release"[\s\S]*<ReleaseHeadRow[\s\S]*head \? <DeployHeadRow[\s\S]*card \? <Card styles=\{styles\}>\{card\}<\/Card>[\s\S]*own\.length \? \(?\s*<Card styles=\{styles\} divided>\s*\{rowViews\(own\)\}/,
    );
    assert.match(cut(project, "function DeployingRow(", "function ConfigureBanner("),
      /deploySource\(i18n, list\)[\s\S]*label=\{deployLabel\(i18n, text, source\)\}[\s\S]*second=\{source \? <DeploySourceLine parts=\{source\} project=\{project\} \/> : undefined\}/);
    // 等你部署的入口卡：自动推进接管时部署时机放在来源行上面，读屏也念
    assert.match(cut(project, "function DeployHeadRow(", "function DeploySourceLine("),
      /deploySource\(i18n, list\)[\s\S]*sourceLine = source \? <DeploySourceLine parts=\{source\} project=\{project\} \/> : null[\s\S]*label=\{deployLabel\(i18n, timing \?[^}]*\}\) : text, source\)\}[\s\S]*second=\{timing \?[\s\S]*\{timing\}<\/Text>\s*\{sourceLine\}[\s\S]*: \(sourceLine \?\? undefined\)\}/);
  });

  test("自动推进接管部署（最窄栏、宽栏，中英文）：英文窄栏按钮折到底部右齐、标题不挤成四行，宽栏和中文照旧并排且不超过两行，非自动部署不变", () => {
    const room = timelineRowW(R.minW);
    const chrome = 2 * (styles.button.paddingHorizontal + styles.button.borderWidth);
    // Chrome 实测系统字宽（13 号 600）：改标题或按钮文案先实测再更新
    const measured = {
      enTitle199: 198.6, // Auto-deploy queued: 199 steps
      enHeadWord: 78.4, // Auto-deploy
      enTail199: 116.9, // queued: 199 steps
      enButton: 91.8, // Manual deploy
      zhTitle4: 99.3, // 待自动部署：4 步
      zhTitle199: 114.2, // 待自动部署：199 步
      zhButton: 49.8, // 手动部署
    };
    const sideMatch = project.match(/AUTO_DEPLOY_SIDE_W = \{ en: (\d+), zh: (\d+) \}/);
    assert.ok(sideMatch, "应定义 AUTO_DEPLOY_SIDE_W 阈值");
    const side = { en: Number(sideMatch[1]), zh: Number(sideMatch[2]) };

    const enButtonW = measured.enButton + chrome;
    const zhButtonW = measured.zhButton + chrome;
    // 最窄栏（199）：英文折到底部（标题独占整行、连 199 steps 也只占一行，按钮不缩不溢），中文照旧并排（4 步一行、199 步不超两行）
    assert.ok(room < side.en, `英文最窄栏 ${room} 应触发按钮折底（阈值 ${side.en}）`);
    assert.ok(measured.enTitle199 <= room, `英文折底后标题 ${measured.enTitle199} 放不进 ${room}`);
    assert.ok(enButtonW <= room, `Manual deploy ${enButtonW} 放不进 ${room}`);
    assert.ok(room >= side.zh, `中文最窄栏 ${room} 应保持并排（阈值 ${side.zh}）`);
    const zhTitleRoom = room - zhButtonW - R.lineGap;
    assert.ok(measured.zhTitle4 <= zhTitleRoom, `中文 4 步并排标题 ${measured.zhTitle4} 超过 ${zhTitleRoom}`);
    assert.ok(measured.zhTitle199 <= 2 * zhTitleRoom, `中文 199 步并排超过两行`);
    // 英文宽到并排阈值及以上：右侧按钮外留够给「Auto-deploy / queued: 199 steps」两行，不再折成三四行
    const enSideRoom = side.en - enButtonW - R.lineGap;
    assert.ok(measured.enHeadWord <= enSideRoom, `英文并排 ${side.en} 时 Auto-deploy 会被截断`);
    assert.ok(measured.enTail199 <= enSideRoom, `英文并排 ${side.en} 时 queued: 199 steps 超过两行（剩 ${enSideRoom}）`);
    // 英文原文和部署时机每个词不溢出
    const words = (text: string) => text.split(/ |(?<=-)/);
    assert.equal(EN.t("project.autoDeployQueuedCount", { count: 199 }), "Auto-deploy queued: 199 steps");
    assert.equal(EN.t("common.action.manualDeploy"), "Manual deploy");
    for (const i18n of [ZH, EN])
      for (const timing of ["end", "asap"] as const)
        for (const word of words(i18n.t(`project.autoDeployTiming.${timing}`)))
          assert.ok(textW(word, styles.muted.fontSize) <= room, `${i18n.lang}「${word}」放不进`);

    const head = cut(project, "function DeployHeadRow(", "function DeploySourceLine(");
    assert.match(cut(project, "function autoDeployStack(", "function DeployHeadRow("), /if \(rowW <= 0\) return false;[\s\S]*AUTO_DEPLOY_SIDE_W\.zh : AUTO_DEPLOY_SIDE_W\.en/);
    assert.match(head, /const stack = Boolean\(auto\) && Boolean\(button\) && autoDeployStack\(rowW, i18n\.lang\);/);
    assert.match(head, /onLayout=\{measure\}[\s\S]*button=\{stack \? null : button\}[\s\S]*\{stack \? <View style=\{\{ flexDirection: "row", justifyContent: "flex-end" \}\}>\{button\}<\/View> : null\}/);
    assert.ok(!/numberOfLines/.test(head), "入口卡的字不截");
    assert.match(cut(src("requirement.tsx"), "function DeployHead(", "function DeployList("), /auto \? <Text style=\{compact \? styles\.muted : styles\.small\}>\{sub\}<\/Text> : sub/, "待部署清单副标题写时机时整句折行");
  });

  test("唯一出处：client 里没有 deployGroups、只有 sections.ts 读 deploy_list；awaitsDeploy 只筛进度条的青段；左栏不看 projectProgress；六处都经 deployListOf", () => {
    const dir = new URL("../client/", import.meta.url);
    const files = readdirSync(dir).filter((f) => /\.tsx?$/.test(f));
    const all = files.map(src).join("\n");
    assert.ok(!/deployGroups/.test(all), "还有 deployGroups");
    assert.deepEqual(files.filter((f) => src(f).includes("deploy_list")), ["sections.ts"]);
    assert.equal(all.match(/\.filter\(awaitsDeploy\)/g)?.length, 1);
    assert.match(cut(src("sections.ts"), "export function deployProgress(", "export function deployLanding("), /\.filter\(awaitsDeploy\)/);
    assert.ok(!src("overview.tsx").includes("projectProgress"), "左栏还在用 projectProgress");
    const [overview, parts, requirement, step] = [src("overview.tsx"), src("parts.tsx"), src("requirement.tsx"), src("step.tsx")];
    const readers: [string, string][] = [
      ["左栏、手机总览", cut(overview, "function RowStatusLine(", "const SPLIT")],
      ["时间轴入口卡", cut(project, "function DeployHeadRow(", "function ConfigureBanner(")],
      ["待部署清单", cut(requirement, "function DeployHead(", "function DeployList(") + cut(requirement, "function DeployList(", "function PlanLine(")],
      ["待你处理", cut(parts, "export function projectWaitingWhat(", "export function stepReq(")],
      ["部署确认弹框", parts],
      ["步骤详情待办卡", cut(step, "function StepBody(", "const fact =")],
    ];
    for (const [what, text] of readers) assert.match(text, /deployListOf\(data|deployListOf\(board\.data/, what);
    assert.match(parts, /deploy: kind === "deploy" \? deployListOf\(board\.data, project\)\.groups/);
  });
});

