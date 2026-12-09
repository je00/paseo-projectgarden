// 提问卡的题目和按钮：时间线卡片（client/question-card.tsx）、胶囊弹层和手机抽屉（client/question-pill.tsx）、
// 单题详情和整轮弹窗（client/question-detail.tsx）共用；看板上的「等你答复」（含文字版）也开这一张（QuestionTarget 的 inbox）。
// 卡头：状态点、轮次标题、「m / n 已答」、「填入全部推荐」、关闭（弹层里是收起）。卡头下面是可选的整卡背景说明（最多露 4 行，
// 多了原地「展开全文」「收起」）。题目每题一块，块间一道面色槽隔开：
// 浅色槽 surface2、块 surface0，深色槽 surface0、块就是插件的卡片（surface1）。每题：等宽题号、题名、题型、右边「详情」，
// 题名（15 粗体主色）和选项（15 中粗主色）最显眼；说明退成 13 号柔和次要色、最多露 3 行（多了下面一行「查看详情」），
// 选项理由退成 12.5 号浅次要色、全露。两样都不套框，行内 Markdown 拆成嵌套的 Text 画（client/words.ts inlineMarkdown；
// Paseo 的 Markdown 定不了字号字色）；单题详情弹窗里同一套字号色阶、说明大半号，拆成块全露（DetailText）。点说明、「查看详情」或「详情」开单题详情弹窗；
// 点选项（含理由）只管选中。补充说明默认收起、点了原地展开（有字的直接是输入框）；开放题直接一个输入框。
// 底栏：整轮总备注、中性的「全部按推荐提交」「填入输入框」、唯一实心的主色「提交回答 / 提交已答 (m/n) / 提交备注」。
// 看板上的不画「填入输入框」「关闭」（关窗是「取消」，草稿留着）；改待消化的答复不画「全部按推荐提交」，主按钮是「保存…」。
// 文字版（一题开放题）卡头写挂在哪、题目正文完整排版直览、不画总备注框。
// 附件（client/question-attachments.tsx）：整轮的排在题目最上面，每题的排在说明下面；胶囊抽屉不画（不包 AskScope）。
// 草稿存在这台设备上：挂着的面板把草稿设置交给 client/question-store.ts（client/memory.tsx useQuestionDraftSettings）。
// 给了 maxHeight（抽屉）时根节点自己限高、中间滚动，卡头吸顶、按钮吸底，总备注挪到题目末尾随内容滚
// （宿主的弹层容器不限高，文档里 flex: 1 的写法吸不了底，探路 12-05）；手机整轮抽屉里（inDialog）撑满抽屉；桌面整轮宽弹窗里
// 跟着内容高、到弹窗限高为止（弹窗只限 maxHeight，这里 flexShrink 收进去），排法一样。
// 手机上选项和按钮至少 44 高，按钮通栏排。
// 颜色只取 theme.colors：主色只给主按钮、选中的单选点和复选框、已答题号；选中的选项是中性的 surface2 底。
import type { PluginTheme } from "@getpaseo/plugin";
import { useComposers } from "@getpaseo/plugin/client";
import { Icon, ScrollView, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { type ReactNode, useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import {
  dismissQuestionRpc,
  formatQuestionReply,
  type Question,
  type QuestionLanguage,
  questionRoundRpc,
  submitQuestionRpc,
} from "../shared/questions";
import type { AttachmentLike } from "../shared/attachments";
import { Card } from "./card";
import { useInboxWrite } from "./data";
import { useLangT } from "./i18n/hooks";
import { askCard, askView, currentOf, discussDraft, type InboxAsk, inboxDiscuss, inboxSubmission, savedText } from "./inbox-store";
import { useQuestionDraftSettings } from "./memory";
import { problemText } from "./problem";
import { AskScope, QuestionAttachments } from "./question-attachments";
import {
  answeredCount,
  appendPrompt,
  clearDraft,
  closeQuestionDetail,
  fillDraft,
  fitDraft,
  hasRecommendation,
  isAnswered,
  openNote,
  openQuestionDetail,
  readQuestionDetail,
  type QuestionDraft,
  type QuestionTarget,
  type QuestionView,
  type Reply,
  recommendedReply,
  replyOf,
  submitLabel,
  syncQuestionDetail,
  targetKey,
  toggleChoice,
  updateDraft,
  useDraft,
  withNote,
  withOverall,
} from "./question-store";
import { useRpcJob } from "./rpc";
import { isDarkTheme, makeStyles } from "./style";
import { parseColor, withAlpha } from "./theme";
import { DETAIL_LINES, type DetailBlock, detailBlocks, detailLong, type InlineLine, inlineMarkdown } from "./words";

// 类型参数用别名：插件检查把小写开头的尖括号当网页写法
type UseLangT = typeof useLangT;
export type T = ReturnType<UseLangT>["t"];
type QuestionStyles = typeof questionStyles;
export type Styles = ReturnType<QuestionStyles>;
type Edit = (change: (draft: QuestionDraft) => QuestionDraft) => void;
/** 时间线里的题带着附件引用（shared/questions.ts RoundQuestion）；草稿、看板上的题只是题本身。 */
type Shown = Question & { attachments?: readonly AttachmentLike[] };

/** 手机上能点的东西至少这么高。 */
const TOUCH = 44;

export function questionStyles(theme: PluginTheme, compact: boolean) {
  const c = theme.colors;
  const dark = isDarkTheme(theme);
  const board = makeStyles(theme, compact);
  const p = board.p;
  const pad = compact ? 12 : 16;
  // 说明的字：主色淡一些（认不出的颜色写法退到次要色），比题名、选项低一档、比选项理由高一档
  const soft = parseColor(c.foreground) ? withAlpha(c.foreground, 0.72) : c.foregroundMuted;
  const chip = { paddingHorizontal: 6, borderRadius: 4, fontSize: 12, lineHeight: 20, overflow: "hidden" as const };
  const press = { borderRadius: 6, paddingHorizontal: 16, alignItems: "center" as const, justifyContent: "center" as const, minHeight: compact ? TOUCH : 32 };
  const outline = { ...press, flexDirection: "row" as const, gap: 6, borderWidth: 1, borderColor: c.border, backgroundColor: c.surface0 };
  return {
    c,
    pad,
    dark,
    board,
    head: { flexDirection: "row" as const, alignItems: "center" as const, flexWrap: "wrap" as const, gap: 8, paddingHorizontal: pad, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: c.border },
    headTitle: { color: c.foreground, fontSize: 15, lineHeight: 22, fontWeight: "600" as const, flexShrink: 1 },
    dot: { width: 8, height: 8, borderRadius: 4 },
    progress: { ...chip, color: c.foregroundMuted, backgroundColor: c.surface2, fontVariant: ["tabular-nums" as const] },
    headRight: { marginLeft: "auto" as const, flexDirection: "row" as const, alignItems: "center" as const, gap: 4 },
    outline: { ...press, minHeight: compact ? 36 : 28, paddingHorizontal: 12, borderWidth: 1, borderColor: c.border, backgroundColor: c.surface0 },
    outlineText: { color: c.foreground, fontSize: 12, fontWeight: "500" as const },
    plain: { ...press, minHeight: compact ? 36 : 28, paddingHorizontal: 8 },
    plainText: { color: c.foregroundMuted, fontSize: 14 },
    // 题目列表：槽比题块深一档（浅色）或浅一档（深色），题块之间留 12
    slot: { backgroundColor: dark ? c.surface0 : c.surface2, padding: compact ? 8 : 12, gap: 12 },
    // 浅色的题块是白底：插件卡片的边和圆角照用，只把底换成 surface0
    blockLight: { backgroundColor: c.surface0 },
    question: { paddingHorizontal: pad, paddingVertical: 12, gap: 8 },
    rule: { height: 1, backgroundColor: c.border },
    qHead: { flexDirection: "row" as const, alignItems: "flex-start" as const, gap: 8 },
    // 题号固定宽高：没答、答了只换颜色，题名的位置一点不动
    qNum: { minWidth: 32, height: 22, paddingHorizontal: 4, borderRadius: 4, alignItems: "center" as const, justifyContent: "center" as const },
    qNumText: { fontSize: 12, lineHeight: 16, fontWeight: "600" as const, fontVariant: ["tabular-nums" as const] },
    qNumOn: { backgroundColor: c.accent },
    qNumOnText: { color: c.accentForeground },
    qNumOff: { backgroundColor: c.surface2 },
    qNumOffText: { color: c.foregroundMuted },
    qTitle: { color: c.foreground, fontSize: 15, lineHeight: 22, fontWeight: "600" as const, flexShrink: 1 },
    qTitleWrap: { flex: 1, minWidth: 0, flexDirection: "row" as const, flexWrap: "wrap" as const, alignItems: "flex-start" as const, columnGap: 8, rowGap: 4 },
    kind: { ...chip, color: c.foregroundMuted, backgroundColor: c.surface2, marginTop: 1 },
    detailButton: { flexDirection: "row" as const, alignItems: "center" as const, gap: 4, height: 22, paddingHorizontal: 4, borderRadius: 4 },
    detailButtonText: { color: c.foregroundMuted, fontSize: 12 },
    option: {
      flexDirection: "row" as const,
      alignItems: "flex-start" as const,
      gap: 12,
      paddingHorizontal: 8,
      paddingVertical: compact ? 11 : 8,
      minHeight: compact ? TOUCH : 0,
      borderRadius: 6,
    },
    optionOn: { backgroundColor: c.surface2 },
    mark: { width: 18, height: 18, marginTop: 2, borderWidth: 1, borderColor: c.foregroundMuted, alignItems: "center" as const, justifyContent: "center" as const },
    markOn: { borderColor: c.accent },
    radio: { borderRadius: 9 },
    radioDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: c.accent },
    check: { borderRadius: 4 },
    checkOn: { backgroundColor: c.accent },
    optionBody: { flex: 1, minWidth: 0, gap: 2 },
    optionHead: { flexDirection: "row" as const, flexWrap: "wrap" as const, alignItems: "center" as const, columnGap: 8, rowGap: 2 },
    optionLabel: { color: c.foreground, fontSize: 15, lineHeight: 22, fontWeight: "500" as const, flexShrink: 1 },
    recommend: { ...chip, color: p.successText, backgroundColor: p.successTint, fontWeight: "600" as const },
    // 外层卡片的说明和选项理由；单题详情弹窗里理由同一档，说明大半号（fullDetail），都拆块全露
    detail: { color: soft, fontSize: 13, lineHeight: 19 },
    reason: { color: c.foregroundMuted, fontSize: 12.5, lineHeight: 18 },
    fullDetail: { color: soft, fontSize: 13.5, lineHeight: 21 },
    fullHeading: { color: c.foreground, fontWeight: "600" as const },
    fullItem: { flexDirection: "row" as const, gap: 6 },
    fullBullet: { opacity: 0.7 },
    fullQuote: { borderLeftWidth: 2, borderLeftColor: c.border, paddingLeft: 10 },
    fullQuoteText: { color: c.foregroundMuted },
    // 独立的代码块：圆角 6（按钮那一档），不是卡片
    fullCode: { backgroundColor: c.surface1, borderWidth: 1, borderColor: c.border, borderRadius: 6, paddingHorizontal: 12, paddingVertical: 9 },
    fullCodeText: { color: soft, fontFamily: "monospace", fontSize: 12.5, lineHeight: 19 },
    more: { color: c.foregroundMuted, fontSize: 12.5, lineHeight: 18, fontWeight: "500" as const },
    // 量说明全文高的一份：看不见、不占地方
    ghost: { position: "absolute" as const, top: 0, left: 0, right: 0, opacity: 0 },
    // 整卡背景说明：卡头下面一条，比题块浅一档的底
    bgBand: { paddingHorizontal: pad, paddingVertical: 11, backgroundColor: c.surface0, borderBottomWidth: 1, borderBottomColor: c.border, gap: 5 },
    bgText: { color: soft, fontSize: 13.5, lineHeight: 21 },
    link: { color: p.accentText, fontSize: 12.5, lineHeight: 18, fontWeight: "500" as const },
    // 看板摘要：草稿进度签、卡片标题、题目一行一题、两行背景预览
    chipWarn: { ...chip, color: p.warningText, backgroundColor: p.warningTint, fontWeight: "600" as const },
    chipAccent: { ...chip, color: p.accentText, backgroundColor: p.accentTint, fontWeight: "600" as const },
    summaryTitle: { color: c.foreground, fontSize: 14, lineHeight: 20, fontWeight: "600" as const, flexShrink: 1 },
    summaryRow: { flexDirection: "row" as const, alignItems: "center" as const, gap: 6 },
    summaryText: { color: c.foreground, fontSize: 13, lineHeight: 19, flexShrink: 1 },
    summaryBg: { color: soft, fontSize: 12.5, lineHeight: 18.5 },
    inline: {
      text: {},
      bold: { fontWeight: "600" as const },
      italic: { fontStyle: "italic" as const },
      code: { fontFamily: "monospace", backgroundColor: c.surface2 },
    },
    addNote: { alignSelf: "flex-start" as const, minHeight: compact ? TOUCH : 24, justifyContent: "center" as const, paddingHorizontal: 8 },
    addNoteText: { color: c.foregroundMuted, fontSize: 12 },
    input: {
      borderWidth: 1,
      borderColor: c.border,
      borderRadius: 6,
      paddingHorizontal: 12,
      paddingVertical: 8,
      minHeight: compact ? TOUCH : 36,
      color: c.foreground,
      backgroundColor: c.surface0,
      fontSize: 14,
      lineHeight: 21,
    },
    inputFocus: { borderColor: c.accent },
    inputTall: { minHeight: 72, textAlignVertical: "top" as const },
    placeholder: c.foregroundMuted,
    foot: { paddingHorizontal: pad, paddingVertical: 12, gap: 8, borderTopWidth: 1, borderTopColor: c.border },
    buttons: compact
      ? { gap: 8 }
      : { flexDirection: "row" as const, alignItems: "center" as const, flexWrap: "wrap" as const, gap: 8 },
    buttonPair: compact ? { flexDirection: "row" as const, gap: 8 } : { flexDirection: "row" as const, gap: 8, marginLeft: "auto" as const },
    secondary: { ...outline, flex: compact ? 1 : undefined },
    // 手机上跟取消、提交并排时按字宽，不跟着平分
    discuss: outline,
    secondaryText: { color: c.foreground, fontSize: 14, fontWeight: "500" as const },
    tick: { color: p.successText, fontSize: 14, fontWeight: "600" as const },
    primary: { ...press, backgroundColor: c.accent, flex: compact ? 1 : undefined },
    primaryText: { color: c.accentForeground, fontSize: 14, fontWeight: "600" as const },
    off: { opacity: 0.45 },
    muted: { color: c.foregroundMuted, fontSize: 14, lineHeight: 21 },
    // 宽弹窗顶栏右上角的关闭
    iconButton: { width: 32, height: 32, borderRadius: 6, alignItems: "center" as const, justifyContent: "center" as const },
    // 桌面胶囊弹层的题目导航：一题一行，题号、题名、摘要、箭头
    navRow: { flexDirection: "row" as const, alignItems: "center" as const, gap: 10, paddingHorizontal: pad, paddingVertical: 8, minHeight: 52 },
    navRowOn: { backgroundColor: c.surface2 },
    navText: { flex: 1, minWidth: 0, gap: 2 },
    navTitle: { color: c.foreground, fontSize: 14, lineHeight: 20, fontWeight: "500" as const },
    navSummary: { color: c.foregroundMuted, fontSize: 12, lineHeight: 17 },
    navTodo: { fontStyle: "italic" as const, opacity: 0.8 },
    navRule: { borderTopWidth: 1, borderTopColor: c.border },
  };
}

export function useQuestionStyles(theme: PluginTheme, compact: boolean): Styles {
  return useMemo(() => questionStyles(theme, compact), [theme, compact]);
}

/** 卡头：点、标题、计数，右边的按钮由调用的给。 */
export function QuestionHead({
  s,
  dot,
  title,
  badge,
  right,
}: {
  s: Styles;
  dot: string;
  title: string | null;
  badge?: string;
  right?: ReactNode;
}) {
  return (
    <View style={s.head}>
      <View style={[s.dot, { backgroundColor: dot }]} />
      {title ? (
        <Text numberOfLines={2} style={s.headTitle}>
          {title}
        </Text>
      ) : null}
      {badge ? <Text style={s.progress}>{badge}</Text> : null}
      {right ? <View style={s.headRight}>{right}</View> : null}
    </View>
  );
}

export function SmallButton({ s, text, onPress, outline, disabled }: { s: Styles; text: string; onPress(): void; outline?: boolean; disabled?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      style={[outline ? s.outline : s.plain, disabled ? s.off : null]}
      onPress={onPress}
    >
      <Text numberOfLines={1} style={outline ? s.outlineText : s.plainText}>
        {text}
      </Text>
    </Pressable>
  );
}

/** 宽弹窗顶栏右上角的关闭（×）。 */
export function CloseButton({ s, t, onPress }: { s: Styles; t: T; onPress(): void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("questions.closeDetail")}
      style={({ pressed }) => [s.iconButton, pressed ? { backgroundColor: s.board.p.pressTint } : null]}
      onPress={onPress}
    >
      <Icon name="X" size={18} color={s.c.foreground} />
    </Pressable>
  );
}

/** 题号：固定宽高，答了换主色底。 */
export function QuestionNumber({ s, t, n, on }: { s: Styles; t: T; n: number; on: boolean }) {
  return (
    <View style={[s.qNum, on ? s.qNumOn : s.qNumOff]}>
      <Text style={[s.qNumText, on ? s.qNumOnText : s.qNumOffText]}>{t("questions.number", { n })}</Text>
    </View>
  );
}

/** 输入框：聚焦时边换主色。 */
export function QuestionInput({
  s,
  value,
  onChange,
  placeholder,
  tall,
}: {
  s: Styles;
  value: string;
  onChange(text: string): void;
  placeholder: string;
  tall?: boolean;
}) {
  const [focused, setFocused] = useState(false);
  return (
    <TextInput
      multiline
      value={value}
      onChangeText={onChange}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      placeholder={placeholder}
      placeholderTextColor={s.placeholder}
      accessibilityLabel={placeholder}
      style={[s.input, tall ? s.inputTall : null, focused ? s.inputFocus : null]}
    />
  );
}

/** 一个选项：整块（含理由）点了只切换选中；悬停、选中都是中性的 surface2 底。reason 由调用的画（卡片上是 OptionReason，详情弹窗里是 DetailText）。 */
export function QuestionOption({
  s,
  t,
  question,
  label,
  recommended,
  reason,
  on,
  onPress,
}: {
  s: Styles;
  t: T;
  question: Question;
  label: string;
  recommended?: boolean;
  reason?: ReactNode;
  on: boolean;
  onPress?: () => void;
}) {
  const single = question.kind === "single";
  const [hovered, setHovered] = useState(false);
  return (
    <Pressable
      accessibilityRole={single ? "radio" : "checkbox"}
      accessibilityState={{ checked: on, disabled: !onPress }}
      accessibilityLabel={t("questions.a11y.option", { label, state: t(on ? "questions.a11y.selected" : "questions.a11y.notSelected") })}
      disabled={!onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={[s.option, on || (hovered && onPress) ? s.optionOn : null]}
      onPress={onPress}
    >
      <View style={[s.mark, single ? s.radio : s.check, on ? s.markOn : null, on && !single ? s.checkOn : null]}>
        {on ? single ? <View style={s.radioDot} /> : <Icon name="Check" size={12} color={s.c.accentForeground} /> : null}
      </View>
      <View style={s.optionBody}>
        <View style={s.optionHead}>
          <Text style={s.optionLabel}>{label}</Text>
          {recommended ? <Text style={s.recommend}>{t("questions.recommended")}</Text> : null}
        </View>
        {reason}
      </View>
    </Pressable>
  );
}

/** 补充说明：有字或点开过就是输入框（只读时是一行字），否则是「+ 添加本题补充说明」；开放题直接是大输入框。 */
export function QuestionNote({ s, t, question, draft, edit }: { s: Styles; t: T; question: Question; draft: QuestionDraft; edit?: Edit }) {
  const note = draft.notes[question.id] ?? "";
  const text = question.kind === "text";
  if (!edit) return note ? <Text style={s.muted}>{text ? note : t("questions.noteLine", { note })}</Text> : null;
  if (text || note || draft.open[question.id])
    return (
      <QuestionInput
        s={s}
        value={note}
        onChange={(value) => edit((d) => withNote(d, question.id, value))}
        placeholder={t(text ? "questions.textPlaceholder" : "questions.notePlaceholder")}
        tall={text}
      />
    );
  return (
    <Pressable accessibilityRole="button" style={s.addNote} onPress={() => edit((d) => openNote(d, question.id))}>
      <Text style={s.addNoteText}>{t("questions.addNote")}</Text>
    </Pressable>
  );
}

/** 行内 Markdown 拆出来的几行画成嵌套的 Text：粗体、斜体、行内代码各自加样式，字号字色跟外层那个 Text。 */
function inlineText(s: Styles, lines: readonly InlineLine[]): ReactNode[] {
  return lines.flatMap((line, i) => [
    ...(i ? [<Text key={`${i}`}>{"\n"}</Text>] : []),
    ...line.map((piece, j) => (
      <Text key={`${i}.${j}`} style={s.inline[piece.kind]}>
        {piece.text}
      </Text>
    )),
  ]);
}

/** 选项理由：12.5 号浅次要色，全露。 */
function OptionReason({ s, text }: { s: Styles; text: string }) {
  const body = useMemo(() => inlineText(s, inlineMarkdown(text)), [s, text]);
  return <Text style={s.reason}>{body}</Text>;
}

/**
 * 单题详情弹窗里的说明（detail：13.5 号柔和次要色，块间 8）和选项理由（reason：12.5 号浅次要色，块间 4）：
 * Markdown 拆成块（words.ts detailBlocks）画成 Text 和 View，字号字色由这里定，全露、不露原始记号。
 */
export function DetailText({ s, text, tone }: { s: Styles; text: string; tone: "detail" | "reason" }) {
  const blocks = useMemo(() => detailBlocks(text), [text]);
  return <DetailBlocks s={s} blocks={blocks} style={tone === "detail" ? s.fullDetail : s.reason} gap={tone === "detail" ? 8 : 4} />;
}

function DetailBlocks({ s, blocks, style, gap, quoted = false }: { s: Styles; blocks: readonly DetailBlock[]; style: TextStyle; gap: number; quoted?: boolean }) {
  const text = [style, quoted ? s.fullQuoteText : null];
  return (
    <View style={{ gap }}>
      {blocks.map((block, i) =>
        block.kind === "paragraph" ? (
          <Text key={i} style={text}>{inlineText(s, block.lines)}</Text>
        ) : block.kind === "heading" ? (
          <Text key={i} style={[...text, s.fullHeading]}>{inlineText(s, block.lines)}</Text>
        ) : block.kind === "list" ? (
          <View key={i} style={{ gap: 4 }}>
            {block.items.map((item, j) => (
              <View key={j} style={[s.fullItem, { paddingLeft: 2 + item.depth * 16 }]}>
                <Text style={[...text, s.fullBullet, { fontVariant: ["tabular-nums"] }]}>{item.marker}</Text>
                <Text style={[...text, { flex: 1, minWidth: 0 }]}>{inlineText(s, item.lines)}</Text>
              </View>
            ))}
          </View>
        ) : block.kind === "quote" ? (
          <View key={i} style={s.fullQuote}>
            <DetailBlocks s={s} blocks={block.blocks} style={style} gap={gap} quoted />
          </View>
        ) : block.kind === "code" ? (
          <View key={i} style={s.fullCode}>
            <Text style={s.fullCodeText}>{block.text}</Text>
          </View>
        ) : (
          <View key={i} style={s.rule} />
        ),
      )}
    </View>
  );
}

type TextStyle = { color: string; fontSize: number; lineHeight: number };

/**
 * 行内 Markdown 的一段字最多露 max 行（open 时全露）：拆成嵌套的 Text 加 numberOfLines，不切半行。超没超（拆出来的行数，
 * 或折行后量出来的高，words.ts detailLong）交给 more 画下面那一行。量高的是另一份看不见、不限行的字，外面一层裁掉，
 * 不撑开弹层里的滚动区；量出的高不随展开变，不会来回重画。
 */
function ClampText({ s, text, style, max, open = false, more }: { s: Styles; text: string; style: TextStyle; max: number; open?: boolean; more(long: boolean): ReactNode }) {
  const lines = useMemo(() => inlineMarkdown(text), [text]);
  const body = useMemo(() => inlineText(s, lines), [s, lines]);
  const [full, setFull] = useState(null as number | null);
  return (
    <>
      <View style={{ overflow: "hidden" }}>
        <Text numberOfLines={open ? undefined : max} style={style}>
          {body}
        </Text>
        <View pointerEvents="none" aria-hidden importantForAccessibility="no-hide-descendants" style={s.ghost}>
          <Text onLayout={(event) => setFull(event.nativeEvent.layout.height)} style={style}>
            {body}
          </Text>
        </View>
      </View>
      {more(detailLong(lines.length, full, style.lineHeight, max))}
    </>
  );
}

/**
 * 卡片上的说明：13 号柔和次要色。能开详情（onDetail）时最多露 3 行，超过 3 行下面一行「查看详情」；
 * 点说明、「查看详情」都开单题详情弹窗。
 */
function QuestionDetailText({ s, t, text, onDetail }: { s: Styles; t: T; text: string; onDetail?: () => void }) {
  const body = useMemo(() => inlineText(s, inlineMarkdown(text)), [s, text]);
  if (!onDetail) return <Text style={s.detail}>{body}</Text>;
  return (
    // 不标 button：网页端 button 里的字会居中；读屏走题头的「详情」
    <Pressable onPress={onDetail} style={{ gap: 2 }}>
      <ClampText s={s} text={text} style={s.detail} max={DETAIL_LINES} more={(long) => (long ? <Text style={s.more}>{`${t("questions.moreDetail")} ›`}</Text> : null)} />
    </Pressable>
  );
}

/** 整卡背景说明露几行。 */
const BACKGROUND_LINES = 4;

/** 整卡背景说明（卡头下面一条）：最多露 4 行，多了下面「展开全文」，展开后「收起」。 */
export function CardBackground({ s, t, text }: { s: Styles; t: T; text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <View style={s.bgBand}>
      <ClampText
        s={s}
        text={text}
        style={s.bgText}
        max={BACKGROUND_LINES}
        open={open}
        more={(long) =>
          long ? (
            <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} style={{ alignSelf: "flex-start" }} onPress={() => setOpen(!open)}>
              <Text style={s.link}>{t(open ? "questions.showLess" : "questions.showAll")}</Text>
            </Pressable>
          ) : null
        }
      />
    </View>
  );
}

/**
 * 一题。edit 不给时只读（已答的卡片展开详情回看原题）；onDetail 给了才有「详情」，说明也能点开。
 * fullBody 给了（文字版那一题）：说明是完整排版的正文直览，不截行。
 */
export function QuestionBlock({
  s,
  t,
  question,
  index,
  draft,
  edit,
  onDetail,
  fullBody,
}: {
  s: Styles;
  t: T;
  question: Shown;
  index: number;
  draft: QuestionDraft;
  edit?: Edit;
  onDetail?: () => void;
  fullBody?: FullBody;
}) {
  const chosen = draft.choices[question.id] ?? [];
  return (
    <Card styles={s.board} style={s.dark ? null : s.blockLight}>
      <View style={s.question}>
        <View style={s.qHead}>
          <QuestionNumber s={s} t={t} n={index + 1} on={isAnswered(draft, question.id)} />
          <View style={s.qTitleWrap}>
            <Text style={s.qTitle}>{question.title}</Text>
            {question.kind !== "single" ? <Text style={s.kind}>{t(`questions.kind.${question.kind}`)}</Text> : null}
          </View>
          {onDetail ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("questions.a11y.detail", { n: index + 1 })}
              hitSlop={{ top: 11, bottom: 11, left: 8, right: 8 }}
              style={({ pressed }) => [s.detailButton, pressed ? { backgroundColor: s.c.surface2 } : null]}
              onPress={onDetail}
            >
              <Icon name="Maximize2" size={12} color={s.c.foregroundMuted} />
              <Text style={s.detailButtonText}>{t("questions.detail")}</Text>
            </Pressable>
          ) : null}
        </View>
        {question.detail ? fullBody ? fullBody(question.detail) : <QuestionDetailText s={s} t={t} text={question.detail} onDetail={onDetail} /> : null}
        <QuestionAttachments items={question.attachments} />
        {question.kind === "text" ? null : (
          <View style={{ gap: 4 }}>
            {question.options.map((option) => (
              <QuestionOption
                key={option.label}
                s={s}
                t={t}
                question={question}
                label={option.label}
                recommended={option.recommended}
                reason={option.reason ? <OptionReason s={s} text={option.reason} /> : null}
                on={chosen.includes(option.label)}
                onPress={edit ? () => edit((d) => toggleChoice(d, question, option.label)) : undefined}
              />
            ))}
          </View>
        )}
        <QuestionNote s={s} t={t} question={question} draft={draft} edit={edit} />
      </View>
    </Card>
  );
}

/** 文字版那一题的正文怎么画：宿主给 BoardMarkdown（这里引 parts 会成环）。 */
export type FullBody = (text: string) => ReactNode;

/** 题目一题一块，排在面色槽里。 */
export function QuestionList({
  round,
  onDetail,
  ...rest
}: {
  s: Styles;
  t: T;
  round: Pick<QuestionView, "questions" | "attachments">;
  draft: QuestionDraft;
  edit?: Edit;
  onDetail?: (index: number) => void;
  fullBody?: FullBody;
}) {
  return (
    <View style={rest.s.slot}>
      <QuestionAttachments round items={round.attachments} />
      {round.questions.map((question, index) => (
        <QuestionBlock key={question.id} {...rest} question={question} index={index} onDetail={onDetail ? () => onDetail(index) : undefined} />
      ))}
    </View>
  );
}

/**
 * 交答复：时间线卡片、弹层、详情和整轮弹窗共用。会话的交给 questions.submit；看板上的写计划仓（pg inbox respond/edit，
 * client/data.ts useInboxWrite），被拒（多半是这件事刚变过）时草稿留着，照重取的看板换成这件事现在的版本和题目，已经不在了关窗。
 * 交上了（含已被处理、投递没确认）清草稿，返回 true。
 */
export function useQuestionSubmit(target: QuestionTarget) {
  const { t } = useLangT();
  const toast = useToast();
  const submit = useRpcJob(submitQuestionRpc);
  const write = useInboxWrite();
  const [busy, setBusy] = useState(false);
  const toSession = async (agentId: string, round: number, out: Reply) => {
    const { status } = await submit({ agentId, round, answers: out.answers, ...(out.note ? { note: out.note } : {}) });
    if (status === "stale") toast.show(t("questions.toast.stale"));
    else if (status === "delivery-unconfirmed") toast.show(t("questions.toast.unconfirmed"), { variant: "warning" });
    else if (status === "invalid-answer") toast.error(t("questions.toast.invalid"));
    else if (status === "too-large") toast.error(t("questions.toast.tooLarge"));
    return status === "submitted" || status === "stale" || status === "delivery-unconfirmed";
  };
  const toInbox = async (ask: InboxAsk, out: Reply) => {
    const result = await write.mutateAsync(inboxSubmission(ask, out));
    if (result.ok) {
      toast.show(savedText({ t }, ask), { variant: "success" });
      return true;
    }
    // 关窗、换版本只动开着的正是这件的那个弹窗（交的时候可能已经换成别的了）
    const now = currentOf(result.board, ask);
    if (!now) {
      const open = readQuestionDetail();
      if (open.open && open.target && targetKey(open.target) === targetKey(target)) closeQuestionDetail();
      toast.error(t("inbox.gone"));
      return false;
    }
    const next = { ...ask, ...now };
    updateDraft(target, (draft) => fitDraft(askCard(next).questions, draft));
    syncQuestionDetail({ kind: "inbox", ask: next }, askView(next));
    toast.error(t("inbox.failed", { reason: problemText({ t }, result.error) ?? t("inbox.unknownReason") }));
    return false;
  };
  const send = async (out: Reply | null) => {
    if (!out) {
      toast.error(t("questions.toast.invalid"));
      return false;
    }
    setBusy(true);
    try {
      const done = target.kind === "session" ? await toSession(target.agentId, target.round, out) : await toInbox(target.ask, out);
      if (done) clearDraft(target);
      return done;
    } catch (caught) {
      toast.error(t("questions.toast.failed", { error: caught instanceof Error ? caught.message : String(caught) }));
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, send };
}

/** 卡头（手机上是抽屉顶栏）的标题：文字版写挂在哪，改待消化的答复前加「修改答复 · 」。 */
export function panelTitle(t: T, target: QuestionTarget, round: Pick<QuestionView, "title">): string {
  const ask = target.kind === "inbox" ? target.ask : null;
  const title = ask && !ask.questions ? ask.where : round.title;
  return ask?.edit ? t("questions.editTitle", { title }) : title;
}

/**
 * 待答的一张卡：卡头、整卡背景说明、题目、总备注和底栏。drawer：手机抽屉里宿主已画了轮次标题，卡头只留计数和按钮；
 * maxHeight：抽屉自己限高（中间滚动、总备注随题目滚）；onCollapse：抽屉的「收起」，不给时卡头是「关闭」（关掉这一轮）。
 * 点「详情」先收起抽屉（不收的话抽屉压在详情弹窗上面），再开单题详情弹窗。
 * inDialog：画在整轮弹窗里（client/question-detail.tsx；桌面宽弹窗、手机底部抽屉）：手机撑满抽屉（题目短时槽色铺到底栏）、桌面贴着内容高，桌面卡头右上角是关窗的 ×，
 * 点「详情」在弹窗里原地切到单题，交了、填入输入框后关窗。
 * 看板上的（target 是 inbox）：只在弹窗里画，没有「填入输入框」「关闭」，底栏多一个「取消」和最左边的「讨论」（关窗、草稿留着，
 * 带着草稿开派发确认框；手机上挤在「取消」左边）；改待消化的答复（ask.edit）
 * 卡头标题前加「修改答复 · 」、不给「全部按推荐提交」、主按钮写「保存…」。文字版（没有提问卡）卡头写挂在哪、
 * 那一题的正文用 fullBody 完整排版、不画总备注框。
 */
export function QuestionPanel({
  target,
  round,
  theme,
  compact,
  drawer,
  maxHeight,
  onCollapse,
  inDialog,
  fullBody,
}: {
  target: QuestionTarget;
  round: QuestionView;
  theme: PluginTheme;
  compact: boolean;
  drawer?: boolean;
  maxHeight?: number;
  onCollapse?: () => void;
  inDialog?: boolean;
  fullBody?: FullBody;
}) {
  useQuestionDraftSettings();
  const s = useQuestionStyles(theme, compact);
  const { lang, t } = useLangT();
  const toast = useToast();
  const draft = useDraft(target);
  const { busy: sending, send } = useQuestionSubmit(target);
  const dismiss = useRpcJob(dismissQuestionRpc);
  const getRound = useRpcJob(questionRoundRpc);
  const session = target.kind === "session" ? target : null;
  const ask = target.kind === "inbox" ? target.ask : null;
  const composers = useComposers({ agentId: session?.agentId ?? "" });
  const [closing, setClosing] = useState(false);
  const busy = sending || closing;
  const editing = !!ask?.edit;
  const single = !!ask && !ask.questions;
  const edit: Edit = (change) => updateDraft(target, change);
  const total = round.questions.length;
  const answered = answeredCount(round.questions, draft);
  const reply = replyOf(round.questions, draft);
  const recommends = hasRecommendation(round.questions);

  const close = async () => {
    if (!session) return;
    setClosing(true);
    try {
      await dismiss({ agentId: session.agentId, round: session.round });
      clearDraft(target);
    } catch (caught) {
      toast.error(t("questions.toast.dismissFailed", { error: caught instanceof Error ? caught.message : String(caught) }));
    } finally {
      setClosing(false);
    }
  };
  const toComposer = async () => {
    const composer = composers[0];
    if (!session || !composer) return toast.error(t("questions.toast.noComposer"));
    if (!reply) return toast.error(t("questions.toast.invalid"));
    // 跟服务端发的同一段字：按项目语言出，取不到照界面语言
    let language: QuestionLanguage = lang === "zh-CN" ? "zh" : "en";
    try {
      language = (await getRound({ agentId: session.agentId })).language ?? language;
    } catch {
      // 取不到项目语言照界面语言
    }
    composer.setPrompt(appendPrompt(composer.prompt, formatQuestionReply(round, reply, language)));
    if (inDialog) closeQuestionDetail();
    await composer.focus().catch(() => undefined);
  };
  const submit = (answer: Reply | null) => void send(answer).then((done) => done && inDialog && closeQuestionDetail());
  const discuss = ask ? inboxDiscuss() : null;
  const toDiscuss = () => {
    if (!ask || !discuss) return;
    closeQuestionDetail();
    discuss(ask, (language) => discussDraft(ask, round.questions, draft, language));
  };
  const detail = (index: number) => {
    onCollapse?.();
    openQuestionDetail(target, round, index, false, inDialog);
  };
  const fills = maxHeight !== undefined || inDialog;
  const title = panelTitle(t, target, round);

  const background = round.detail ? <CardBackground s={s} t={t} text={round.detail} /> : null;
  const note = single ? null : (
    <View style={fills ? { paddingHorizontal: s.pad, paddingBottom: 12, backgroundColor: s.slot.backgroundColor } : undefined}>
      <QuestionInput s={s} value={draft.note} onChange={(text) => edit((d) => withOverall(d, text))} placeholder={t("questions.overallPlaceholder")} />
    </View>
  );
  const questions = <QuestionList s={s} t={t} round={round} draft={draft} edit={edit} onDetail={single ? undefined : detail} fullBody={single ? fullBody : undefined} />;
  const list = onCollapse && !inDialog ? questions : (
    <AskScope target={target} round={round} styles={s.board} theme={theme} compact={compact} inDialog={inDialog}>
      {questions}
    </AskScope>
  );
  const secondary = (text: string, onPress: () => void, disabled = false) => (
    <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} style={[s.secondary, disabled ? s.off : null]} onPress={onPress}>
      <Text numberOfLines={1} style={s.secondaryText}>{text}</Text>
    </Pressable>
  );
  const discussButton = discuss ? (
    <Pressable accessibilityRole="button" disabled={busy} style={[s.discuss, busy ? s.off : null]} onPress={toDiscuss}>
      <Text numberOfLines={1} style={s.secondaryText}>{t("common.action.discuss")}</Text>
    </Pressable>
  ) : null;
  const buttons = (
    <View style={s.buttons}>
      {compact ? null : discussButton}
      {recommends && !editing ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: busy, busy }}
          disabled={busy}
          style={[s.secondary, busy ? s.off : null]}
          onPress={() => submit(recommendedReply(round.questions, draft))}
        >
          <Text numberOfLines={1} style={s.secondaryText}>
            <Text style={s.tick}>{"✓ "}</Text>
            {t("questions.submitRecommended")}
          </Text>
        </Pressable>
      ) : null}
      <View style={s.buttonPair}>
        {compact ? discussButton : null}
        {session ? secondary(t("questions.toComposer"), () => void toComposer(), !reply) : secondary(t("questions.cancel"), closeQuestionDetail)}
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: !reply || busy, busy }}
          disabled={!reply || busy}
          style={[s.primary, !reply || busy ? s.off : null]}
          onPress={() => submit(reply)}
        >
          <Text numberOfLines={1} style={s.primaryText}>{submitLabel({ t }, answered, total, draft.note, editing)}</Text>
        </Pressable>
      </View>
    </View>
  );
  const head = (
    <QuestionHead
      s={s}
      dot={s.c.statusWarning}
      title={drawer ? null : title}
      badge={t("questions.progress", { answered, total })}
      right={
        <>
          {recommends ? <SmallButton s={s} outline text={t("questions.fillAll")} onPress={() => edit((d) => fillDraft(round.questions, d))} /> : null}
          {inDialog ? (
            compact ? null : <CloseButton s={s} t={t} onPress={closeQuestionDetail} />
          ) : onCollapse ? (
            <SmallButton s={s} text={t("questions.collapse")} onPress={onCollapse} />
          ) : session ? (
            <SmallButton s={s} text={t("questions.dismiss")} disabled={busy} onPress={() => void close()} />
          ) : null}
        </>
      }
    />
  );
  // 手机抽屉里的整轮撑满抽屉（题目短时槽色铺到底栏）；桌面宽弹窗跟着内容高、到弹窗限高为止（client/dialog.tsx fitHeight）
  const fill = inDialog && compact;
  if (fills)
    return (
      <View style={fill ? { flex: 1 } : inDialog ? { flexShrink: 1, alignSelf: "stretch" } : { maxHeight, alignSelf: "stretch" }}>
        {head}
        <ScrollView
          style={fill ? { flex: 1 } : { flexShrink: 1 }}
          contentContainerStyle={inDialog ? { flexGrow: fill ? 1 : 0, backgroundColor: s.slot.backgroundColor } : undefined}
          keyboardShouldPersistTaps="handled"
        >
          {background}
          {list}
          {note}
        </ScrollView>
        <View style={s.foot}>{buttons}</View>
      </View>
    );
  return (
    <View>
      {head}
      {background}
      {list}
      <View style={s.foot}>
        {note}
        {buttons}
      </View>
    </View>
  );
}
