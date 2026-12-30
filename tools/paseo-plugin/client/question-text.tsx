// 提问卡里带记号的字：整卡背景、题目说明、选项理由在卡面上的画法（正文段加命令框，client/words.ts cardSegments），单题详情弹窗里
// 拆块全露的画法（detailBlocks），链接（点开、复制地址）和带「复制」的命令框。字都能选中。
// 行内 Markdown 拆成嵌套的 Text 画（inlineMarkdown），不用 Paseo 的 Markdown（定不了字号字色）。题目和按钮在 client/question-form.tsx。
import { copyText, ExternalLink, Icon, useToast } from "@getpaseo/plugin/client/ui";
import { type ReactNode, useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useLangT } from "./i18n/hooks";
import type { Styles, T } from "./question-form";
import { cardSegments, DETAIL_LINES, type DetailBlock, detailBlocks, detailLong, type InlineLine, inlineMarkdown } from "./words";

type TextStyle = { color: string; fontSize: number; lineHeight: number };

/** 整卡背景说明露几行。 */
const BACKGROUND_LINES = 4;
/** 卡面上的命令框最多露几行；复制的照旧是完整的。 */
const CODE_LINES = 5;

function useCopy(): (text: string) => void {
  const toast = useToast();
  const { t } = useLangT();
  return (text) =>
    void copyText(text).then(
      () => toast.show(t("questions.copied"), { variant: "success" }),
      () => toast.error(t("questions.copyFailed")),
    );
}

/**
 * 链接：字点了打开地址，后面的小按钮复制原始地址。整个是段落里的一截（网页端 View 在 Text 里自动按行内排）。
 * ghost 是量高的那一份：占同样的地方、不能点。
 */
function LinkPiece({ s, base, text, href, ghost }: { s: Styles; base: TextStyle; text: string; href: string; ghost: boolean }) {
  const { t } = useLangT();
  const copy = useCopy();
  const label = <Text style={[base, s.textLink, text === href ? s.textUrl : null]}>{text}</Text>;
  return (
    <View style={s.linkRun}>
      <View style={s.linkLabel}>{ghost ? <View style={s.linkGhost}>{label}</View> : <ExternalLink href={href}>{label}</ExternalLink>}</View>
      {ghost ? (
        <View style={s.copyIcon} />
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("questions.copyLink")}
          hitSlop={8}
          style={({ pressed }) => [s.copyIcon, pressed ? { backgroundColor: s.board.p.pressTint } : null]}
          onPress={() => copy(href)}
        >
          <Icon name="Copy" size={12} color={s.c.foregroundMuted} />
        </Pressable>
      )}
    </View>
  );
}

/** 行内 Markdown 拆出来的几行画成嵌套的 Text：粗体、斜体、行内代码各自加样式，字号字色跟外层那个 Text（base）。 */
function inlineText(s: Styles, lines: readonly InlineLine[], base: TextStyle, ghost = false): ReactNode[] {
  return lines.flatMap((line, i) => [
    ...(i ? [<Text key={`${i}`}>{"\n"}</Text>] : []),
    ...line.map((piece, j) =>
      piece.kind === "link" ? (
        <LinkPiece key={`${i}.${j}`} s={s} base={base} text={piece.text} href={piece.href} ghost={ghost} />
      ) : (
        <Text key={`${i}.${j}`} style={s.inline[piece.kind]}>
          {piece.text}
        </Text>
      ),
    ),
  ]);
}

/** 代码块：等宽可选中，右上角「复制」拷全文；max 给了只露这么多行。 */
function CommandBox({ s, code, max }: { s: Styles; code: string; max?: number }) {
  const { t } = useLangT();
  const copy = useCopy();
  return (
    <View style={s.command}>
      <Text selectable numberOfLines={max} style={s.commandText}>
        {code}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("questions.copyCommand")}
        hitSlop={8}
        style={({ pressed }) => [s.copyButton, pressed ? { backgroundColor: s.board.p.pressTint } : null]}
        onPress={() => copy(code)}
      >
        <Icon name="Copy" size={12} color={s.c.foregroundMuted} />
        <Text style={s.detailButtonText}>{t("questions.copy")}</Text>
      </Pressable>
    </View>
  );
}

/**
 * 最多露 max 行的一段字（open 时全露）：嵌套的 Text 加 numberOfLines，不切半行。量高的是另一份看不见、不限行的字，外面一层裁掉，
 * 不撑开弹层里的滚动区；量出的高不随展开变，不会来回重画。
 */
function ClampText({ s, rows, style, max, open, onFull }: { s: Styles; rows: readonly InlineLine[]; style: TextStyle; max: number; open: boolean; onFull(height: number): void }) {
  return (
    <View style={{ overflow: "hidden" }}>
      <Text selectable numberOfLines={open ? undefined : max} style={style}>
        {inlineText(s, rows, style)}
      </Text>
      <View pointerEvents="none" aria-hidden importantForAccessibility="no-hide-descendants" style={s.ghost}>
        <Text onLayout={(event) => onFull(event.nativeEvent.layout.height)} style={style}>
          {inlineText(s, rows, style, true)}
        </Text>
      </View>
    </View>
  );
}

/**
 * 卡面上的一段说明：正文段和命令框按原文顺序排。lines 给了时每段正文最多露这么多行，codeLines 是命令框最多露的行数
 * （open 时都全露）；有一段超了（words.ts detailLong，代码按原文行数）交给 more 画下面那一行。
 */
function CardText({
  s,
  text,
  style,
  lines,
  codeLines,
  open = false,
  more,
}: {
  s: Styles;
  text: string;
  style: TextStyle;
  lines?: number;
  codeLines?: number;
  open?: boolean;
  more?(long: boolean): ReactNode;
}) {
  const segments = useMemo(
    () => cardSegments(text).map((segment) => ({ ...segment, rows: segment.kind === "text" ? inlineMarkdown(segment.text) : [] })),
    [text],
  );
  const [full, setFull] = useState({} as Readonly<Record<number, number>>);
  const long = segments.some((segment, i) =>
    segment.kind === "code"
      ? codeLines !== undefined && segment.text.split("\n").length > codeLines
      : lines !== undefined && detailLong(segment.rows.length, full[i] ?? null, style.lineHeight, lines),
  );
  return (
    <>
      {segments.map((segment, i) =>
        segment.kind === "code" ? (
          <CommandBox key={i} s={s} code={segment.text} max={open ? undefined : codeLines} />
        ) : lines === undefined ? (
          <Text key={i} selectable style={style}>
            {inlineText(s, segment.rows, style)}
          </Text>
        ) : (
          <ClampText key={i} s={s} rows={segment.rows} style={style} max={lines} open={open} onFull={(height) => setFull((known) => (known[i] === height ? known : { ...known, [i]: height }))} />
        ),
      )}
      {more?.(long)}
    </>
  );
}

/** 卡片上的选项理由：12.5 号浅次要色，字全露。 */
export function OptionReason({ s, text }: { s: Styles; text: string }) {
  return <CardText s={s} text={text} style={s.reason} codeLines={CODE_LINES} />;
}

/**
 * 卡片上的说明：13 号柔和次要色。能开详情（onDetail）时每段最多露 3 行，超了下面一行「查看详情」开单题详情弹窗；
 * 点说明本身不开弹窗，拖选、长按复制不会误弹。
 */
export function QuestionDetailText({ s, t, text, onDetail }: { s: Styles; t: T; text: string; onDetail?: () => void }) {
  return (
    <View style={{ gap: 4 }}>
      <CardText
        s={s}
        text={text}
        style={s.detail}
        lines={onDetail ? DETAIL_LINES : undefined}
        codeLines={onDetail ? CODE_LINES : undefined}
        more={(long) =>
          long && onDetail ? (
            // 不标 button：网页端 button 里的字会居中；读屏走题头的「详情」
            <Pressable hitSlop={8} style={{ alignSelf: "flex-start" }} onPress={onDetail}>
              <Text style={s.more}>{`${t("questions.moreDetail")} ›`}</Text>
            </Pressable>
          ) : null
        }
      />
    </View>
  );
}

/** 整卡背景说明（卡头下面一条）：每段最多露 4 行，多了下面「展开全文」，展开后「收起」。 */
export function CardBackground({ s, t, text }: { s: Styles; t: T; text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <View style={s.bgBand}>
      <CardText
        s={s}
        text={text}
        style={s.bgText}
        lines={BACKGROUND_LINES}
        codeLines={CODE_LINES}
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
          <Text key={i} selectable style={text}>{inlineText(s, block.lines, style)}</Text>
        ) : block.kind === "heading" ? (
          <Text key={i} selectable style={[...text, s.fullHeading]}>{inlineText(s, block.lines, style)}</Text>
        ) : block.kind === "list" ? (
          <View key={i} style={{ gap: 4 }}>
            {block.items.map((item, j) => (
              <View key={j} style={[s.fullItem, { paddingLeft: 2 + item.depth * 16 }]}>
                <Text style={[...text, s.fullBullet, { fontVariant: ["tabular-nums"] }]}>{item.marker}</Text>
                <Text selectable style={[...text, { flex: 1, minWidth: 0 }]}>{inlineText(s, item.lines, style)}</Text>
              </View>
            ))}
          </View>
        ) : block.kind === "quote" ? (
          <View key={i} style={s.fullQuote}>
            <DetailBlocks s={s} blocks={block.blocks} style={style} gap={gap} quoted />
          </View>
        ) : block.kind === "code" ? (
          <CommandBox key={i} s={s} code={block.text} />
        ) : (
          <View key={i} style={s.rule} />
        ),
      )}
    </View>
  );
}
