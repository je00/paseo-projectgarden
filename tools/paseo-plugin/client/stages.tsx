// 左侧时间线的轨道零件（RailSection：竖轨、节点、段头，步骤栏「进展」和项目栏「需求」页共用），步骤页「进展」的分段和栏头色签
// （需求「步骤进展改左侧时间线并去顶栏阶段条」）：栏头标题行右端（手机在标签条右端）一枚色签，两个标签页都在；正文 track 有几格分几段
// （detail.ts stepStages），每段左边一条竖轨串起来，节点、连线、段名的颜色照 detail.ts trackCell 和 stageRail。
import { Icon } from "@getpaseo/plugin/client/ui";
import type { ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import type { StepRow } from "../shared/board";
import { GardenGlyph } from "./icon";
import { cellName, type RailLine, type Stage, stageGapText, stageRail, stageWhenText, trackCell, trackIndex } from "./detail";
import { useI18n } from "./i18n";
import { useOpen } from "./memory";
import { Spinner, useBoardContext } from "./parts";
import type { Blockable, RailSpin } from "./sections";
import { stepPart } from "./progress-bars";
import { filterTone, GARDEN_NODE, type GardenNode, nodeSpot, PROJECT_TIMELINE, RAIL_NODE, type RailNode, STAGE_RAIL, stageLook } from "./style";
import type { Palette } from "./theme";

/** 画色签要的：此刻在哪格、领不领得了、走哪几格。 */
export type TrackStep = Blockable & Pick<StepRow, "no_deploy" | "no_release"> & { track: { state: string }[] };

/** 停在已合并、已部署的色签：淡底、细边照已合并，字照这一步落在条上哪段（待部署、待发布或已合并）。 */
function mergedLook(p: Palette, tone: { tint: string; text: string }) {
  return { box: { backgroundColor: tone.tint, borderColor: p.mergedBorder }, text: tone.text };
}

/**
 * 栏头标题行右端的色签：此刻这格的名字，都是「淡底 + 1px 细边 + 语义色字」。此刻这格主题主色淡底主色字，停在「已合并」「已部署」的
 * 浅一档成功色淡底成功色字（部署、发布都开的步跟四段条一样分待部署浅绿、待发布中绿，progress-bars.ts stepPart）；领不了的「已细化」和需求没澄清的「已登记」中性灰底、明显灰描边、加粗深灰字（不带色相）；走完了终点那格
 * 成功色淡底、浓一档的成功色边、成功色字。不在格子上（候选）不画。
 */
export function StageBadge({ step }: { step: TrackStep }) {
  const i18n = useI18n();
  const { styles } = useBoardContext();
  const at = trackIndex(step);
  if (at < 0) return null;
  const name = cellName(i18n, step.track[at].state, step);
  const p = styles.p;
  const kind = trackCell(step, at);
  const look =
    kind === "done"
      ? { box: { backgroundColor: p.successTint, borderColor: p.successBorder }, text: p.successText }
      : kind === "blocked"
        ? { box: { backgroundColor: p.blockedTint, borderColor: p.blockedLine }, text: p.blockedText }
        : kind === "merged"
          ? mergedLook(p, filterTone(p, stepPart(step, step)))
          : { box: { backgroundColor: p.accentTint, borderColor: p.accentBorder }, text: p.accentText };
  return (
    <View accessibilityLabel={i18n.t("step.trackAt", { cell: name })} style={[styles.stageTag, look.box]}>
      <Text numberOfLines={1} style={{ fontSize: 12, color: look.text, fontWeight: "700" }}>
        {name}
      </Text>
    </View>
  );
}


/**
 * 左轨：上截线、节点、下截线；下截撑满这一段的高；top、bottom 是两截线的颜色（transparent 不画）。两条时间轴都走这里，节点几何只这一份。
 * 步骤栏「进展」画圆点（RailNode）：没光晕的点比节点位窄，节点位里垫上下两半截线免得断开；带光晕的不垫，光晕是半透明的，垫了会透出线；
 * 转圈也不垫，底下先铺一块页面底色的圆盖住线头（环是空心的）。
 * 项目栏时间轴画园艺图标（GardenNode，tight）：没有圆底托，底下垫一块同大的页面底色圆盖住竖轨；在跑时换成外环包着小一号的图标。
 */
function Rail({ node, top, bottom, tight }: { node: RailNode | GardenNode; top: string; bottom: string; tight: boolean }) {
  const { styles, theme } = useBoardContext();
  const N = RAIL_NODE;
  const railW = tight ? PROJECT_TIMELINE.railW : STAGE_RAIL.w;
  const mask = (size: number) => [nodeSpot(railW, size), { borderRadius: size / 2, backgroundColor: theme.colors.surface0 }];
  let mark: ReactNode;
  if ("garden" in node) {
    const G = GARDEN_NODE;
    mark = node.spin ? (
      <View style={mask(G.ring)}>
        <Spinner tone={node.spin} size={G.ring} ring={G.ring} ringW={G.ringW}>
          <GardenGlyph icon={node.garden} size={G.inner} color={node.color} />
        </Spinner>
      </View>
    ) : (
      <View style={[mask(G.rest), { alignItems: "center", justifyContent: "center" }]}>
        <GardenGlyph icon={node.garden} size={G.rest} color={node.color} />
      </View>
    );
  } else if (node.spin) {
    mark = (
      <View style={mask(N.halo)}>
        <Spinner tone={node.spin} size={N.halo} ring={N.halo} core={N.dot} coreColor={node.dot} />
      </View>
    );
  } else {
    mark = (
      <>
        {node.halo ? (
          <View style={[styles.stageHalo, { backgroundColor: node.halo }]} />
        ) : (
          <>
            <View style={[styles.stageRailThrough, { top: 0, backgroundColor: top }]} />
            <View style={[styles.stageRailThrough, { top: N.box / 2, backgroundColor: bottom }]} />
          </>
        )}
        <View
          style={{
            width: N.dot,
            height: N.dot,
            borderRadius: N.dot / 2,
            backgroundColor: node.hollow ? theme.colors.surface0 : node.dot,
            borderWidth: node.hollow ? 1.5 : 0,
            borderColor: theme.colors.border,
          }}
        />
      </>
    );
  }
  return (
    <View style={tight ? styles.tlRail : styles.stageRail}>
      <View style={[tight ? styles.tlRailTop : styles.stageRailTop, { backgroundColor: top }]} />
      <View style={tight ? styles.tlNodeBox : styles.stageNodeBox}>{mark}</View>
      <View style={[styles.stageRailBottom, { backgroundColor: bottom }]} />
    </View>
  );
}

/**
 * 左侧时间线上的一段（步骤栏「进展」、项目栏「需求」页共用的轨道零件）：左边竖轨，右边段头一行和段身。
 * 段头从左到右：段名、after（紧跟段名的灰字：时刻、还差什么、条数）、弹性留白、段身收着时的 summary、right（按钮）、能折时的箭头；
 * 给了 onToggle 的整个段头是按钮（label 是读屏念的）。open：段身画不画。last：末一段，段身底下不再留白。
 * fixed：段头下面、折叠管不到的一格（「想法」段记想法的框）：段折着、段是空的也画，段身展开时接在它下面。
 * tight：项目栏的紧凑尺寸（style.ts PROJECT_TIMELINE：轨道、段头、段间都收紧），步骤栏「进展」不给、照旧宽松。
 */
export function RailSection({
  node,
  top,
  bottom,
  last,
  name,
  nameStyle,
  after,
  summary,
  right,
  open,
  onToggle,
  label,
  bodyStyle,
  fixed,
  tight = false,
  children,
}: {
  node: RailNode | GardenNode;
  top: string;
  bottom: string;
  last: boolean;
  name: string;
  nameStyle: { color: string; fontWeight: "500" | "600" | "700" };
  after?: ReactNode;
  summary?: ReactNode;
  right?: ReactNode;
  open: boolean;
  onToggle?: () => void;
  label: string;
  bodyStyle?: { paddingTop?: number; paddingBottom?: number };
  fixed?: ReactNode;
  tight?: boolean;
  children?: ReactNode;
}) {
  const { styles } = useBoardContext();
  const shownSummary = summary && !open ? <View style={[styles.row, { gap: 8, flexShrink: 1, minWidth: 0 }]}>{summary}</View> : null;
  // 右端一组（摘要、按钮、折叠箭头）靠 marginLeft auto 推到右边，不另放撑开的空格（空格在 gap 下要白占一格）
  const end = shownSummary || right || onToggle;
  const head = (
    <View style={tight ? styles.tlHead : styles.stageHead}>
      <Text numberOfLines={1} style={[styles.stageName, nameStyle]}>
        {name}
      </Text>
      {after}
      {end ? (
        <View style={styles.headEnd}>
          {shownSummary}
          {right}
          {onToggle ? <Icon name={open ? "ChevronDown" : "ChevronRight"} size={14} color={styles.iconMuted} /> : null}
        </View>
      ) : null}
    </View>
  );
  return (
    <View style={tight ? styles.tlItem : styles.stageItem}>
      <Rail node={node} top={top} bottom={bottom} tight={tight} />
      <View style={[tight ? styles.tlContent : styles.stageContent, last ? { paddingBottom: 0 } : null]}>
        {onToggle ? (
          <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} accessibilityLabel={label} onPress={onToggle}>
            {head}
          </Pressable>
        ) : (
          head
        )}
        {fixed || (open && children) ? (
          <View style={[tight ? styles.tlBody : styles.stageBody, bodyStyle]}>
            {fixed}
            {open ? children : null}
          </View>
        ) : null}
      </View>
    </View>
  );
}

/**
 * 「进展」时间线上的一段（照 RailSection）：右边标题行是加粗的段名加到这一格的时刻（没到的写还差什么），右边 right（当前段的按钮）；
 * 走过的、当前的段有内容（foldable）才画箭头、才能点着收放，走过的收着时右边再写 summary；没到的不折，children 直接列在下面。
 * 展开收起按「哪一步、此刻在哪格、哪一段」记（memoKey 带上此刻的格，换格后默认跟着变：当前段开、走过的收）。
 * 节点、连线、段名的颜色照 detail.ts trackCell、stageRail 和 style.ts stageLook。
 */
export function StageSection({
  stage,
  label,
  memoKey,
  first,
  last,
  foldable,
  summary,
  right,
  spin = null,
  children,
}: {
  stage: Stage;
  label: string;
  memoKey: string;
  first: boolean;
  last: boolean;
  foldable: boolean;
  summary?: ReactNode;
  /** 转不转（sections.ts stepStageSpin，只给当前段）。 */
  spin?: RailSpin;
  right?: ReactNode;
  children?: ReactNode;
}) {
  const i18n = useI18n();
  const { styles, theme } = useBoardContext();
  const [open, setOpen] = useOpen(`stage:${memoKey}/${stage.state}`, stage.place === "current");
  const ahead = stage.place === "ahead";
  const look = stageLook(stage.cell, styles.p, theme.colors);
  const turning = stage.place === "current" ? spin : null;
  const rail = stageRail(stage.place, first, last);
  const line = (part: RailLine) => (part === "passed" ? styles.p.successLine : part === "ahead" ? theme.colors.border : "transparent");
  const whenText = stage.when ? stageWhenText(i18n, stage.when) : null;
  const gapText = stage.gap ? stageGapText(i18n, stage.gap) : null;
  const after = whenText ? (
    <Text numberOfLines={1} style={stage.when?.kind === "none" ? styles.muted : styles.stageWhen}>
      {whenText}
    </Text>
  ) : gapText ? (
    <Text numberOfLines={1} style={[styles.muted, { flexShrink: 1 }]}>
      {gapText}
    </Text>
  ) : null;
  return (
    <RailSection
      // 蓝转时圆心也换运行蓝（主题主色是绿的时不出绿心蓝环）
      node={{ dot: turning === "blue" ? styles.p.info : look.dot, halo: look.halo, hollow: stage.cell === "ahead", spin: turning }}
      top={line(rail.top)}
      bottom={line(rail.bottom)}
      last={last}
      name={label}
      nameStyle={{ color: look.name, fontWeight: look.weight }}
      after={after}
      summary={open ? undefined : summary}
      right={right}
      open={ahead || (foldable && open)}
      onToggle={foldable ? () => setOpen(!open) : undefined}
      label={[label, whenText].filter(Boolean).join(i18n.t("step.sep"))}
      bodyStyle={ahead ? { paddingTop: 0, paddingBottom: 10 } : undefined}
    >
      {children}
    </RailSection>
  );
}
