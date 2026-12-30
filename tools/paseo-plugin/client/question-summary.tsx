// 提问卡的摘要，三处共用：时间线里不再待答的一轮（client/question-card.tsx）、看板上「等你答复」卡片里的紧凑摘要
// （client/parts.tsx WaitingCard：需求页、步骤详情、待跟进）和待消化里已答复的卡（client/inbox.tsx ResolvedCard、撤回确认框）。
// 已答的逐题一行「题号 题名 → 所选项 · 补充」加总备注（client/question-store.ts summaryOf）；「展开详情」回看原题（只读，标出选了哪些，
// 带附件的照旧能直览、点开），点每题「详情」开只读的单题详情弹窗。待答的摘要：卡片标题、最多 3 题（多的写「+ 还有 N 题」）、两行背景预览，
// 卡头的签照这台设备上的草稿写「待答 N 题」「已答 m/n · 待提交」「已填满 · 待提交」，跟着草稿实时变。
// 不引 client/parts.tsx（parts 要引这里，会成环）：文字版正文要整段 Markdown 的由调用的传 fullBody。
import type { PluginTheme } from "@getpaseo/plugin";
import { useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { QuestionRound } from "../shared/questions";
import { useLangT } from "./i18n/hooks";
import { askCard, type InboxAsk } from "./inbox-store";
import { AskScope } from "./question-attachments";
import { type FullBody, QuestionHead, QuestionList, QuestionNumber, type Styles, type T, useQuestionStyles } from "./question-form";
import { CardBackground } from "./question-text";
import {
  askBadge,
  draftFromReply,
  isAnswered,
  openQuestionDetail,
  type QuestionTarget,
  type QuestionView,
  sessionTarget,
  summaryOf,
  useDraft,
} from "./question-store";
import { plain } from "./words";

/** 看板上的摘要照看板的主题和宽窄排（这里拿不到看板的 context）。 */
type Look = { theme: PluginTheme; compact: boolean };

/** 待答摘要最多列几题。 */
const SUMMARY_QUESTIONS = 3;

/** 已答的逐题一行，有总备注的隔一道线写在下面。 */
export function AnsweredLines({ s, t, view }: { s: Styles; t: T; view: Pick<QuestionView, "questions" | "answers" | "note"> }) {
  const byId = new Map(view.answers?.map((answer) => [answer.id, answer]));
  return (
    <>
      {view.questions.map((question, index) => {
        const answer = byId.get(question.id);
        const line = summaryOf({ t }, question, answer);
        return (
          <View key={question.id} style={s.qHead}>
            <QuestionNumber s={s} t={t} n={index + 1} on={!!answer} />
            <Text selectable style={[s.muted, { flex: 1, minWidth: 0 }]}>
              {`${question.title} ${t("questions.arrow")} `}
              <Text style={line.chosen ? s.optionLabel : { fontStyle: "italic" }}>{line.main}</Text>
              {line.note ?? ""}
            </Text>
          </View>
        );
      })}
      {view.note ? (
        <>
          <View style={[s.rule, { marginVertical: 4 }]} />
          <Text selectable style={s.muted}>{t("questions.overall", { note: view.note })}</Text>
        </>
      ) : null}
    </>
  );
}

/** 回看原题：整卡背景说明、只读的题目（点「详情」开只读的单题详情；给了 fullBody 的文字版正文整段直览）、总备注。 */
function AnsweredDetail({
  s,
  t,
  target,
  view,
  framed,
  fullBody,
  theme,
  compact,
}: {
  s: Styles;
  t: T;
  target: QuestionTarget;
  view: QuestionView;
  framed?: boolean;
  fullBody?: FullBody;
} & Look) {
  const draft = useMemo(() => draftFromReply(view), [view]);
  const box = framed ? { borderRadius: 8, overflow: "hidden" as const } : null;
  return (
    <>
      {view.detail ? (
        <View style={framed ? [box, { borderWidth: 1, borderColor: s.c.border }] : null}>
          <CardBackground s={s} t={t} text={view.detail} />
        </View>
      ) : null}
      <View style={box}>
        <AskScope target={target} round={view} styles={s.board} theme={theme} compact={compact}>
          <QuestionList
            s={s}
            t={t}
            round={view}
            draft={draft}
            onDetail={fullBody ? undefined : (index) => openQuestionDetail(target, view, index, true)}
            fullBody={fullBody}
          />
        </AskScope>
      </View>
      {view.note ? (
        <View style={framed ? null : s.foot}>
          <Text selectable style={s.muted}>{t("questions.overall", { note: view.note })}</Text>
        </View>
      ) : null}
    </>
  );
}

/** 时间线里不再待答的一轮：卡头写状态，已回答的列逐题摘要；「展开详情」回看原题。 */
export function RoundSummary({ agentId, round, theme, compact }: { agentId: string; round: QuestionRound; theme: PluginTheme; compact: boolean }) {
  const s = useQuestionStyles(theme, compact);
  const { t } = useLangT();
  const [open, setOpen] = useState(false);
  const answered = round.state === "answered";
  return (
    <View>
      <QuestionHead
        s={s}
        dot={answered ? s.c.statusSuccess : s.c.foregroundMuted}
        title={t("questions.headState", { title: round.title, state: t(`questions.state.${round.state}`, {}) })}
        right={
          <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} style={s.plain} onPress={() => setOpen(!open)}>
            <Text style={s.plainText}>{t(open ? "questions.hideDetails" : "questions.showDetails")}</Text>
          </Pressable>
        }
      />
      {answered && !open ? (
        <View style={[s.question, { gap: 6 }]}>
          <AnsweredLines s={s} t={t} view={round} />
        </View>
      ) : null}
      {open ? <AnsweredDetail s={s} t={t} target={sessionTarget(agentId, round.round)} view={round} theme={theme} compact={compact} /> : null}
    </View>
  );
}

/**
 * 待消化里已答复的一件（client/inbox.tsx ResolvedCard 套在看板卡片里）：卡头绿点「已答复」、卡片标题，右边挂在哪和时刻；
 * 下面逐题摘要，展开（open）换成回看原题。底下的「展开详情」「修改」「撤回」由卡片画。
 */
export function ResolvedAsk({
  ask,
  view,
  head,
  open,
  fullBody,
  theme,
  compact,
}: { ask: InboxAsk; view: QuestionView; head: string; open: boolean; fullBody: FullBody } & Look) {
  const s = useQuestionStyles(theme, compact);
  const { t } = useLangT();
  const target: QuestionTarget = { kind: "inbox", ask };
  return (
    <>
      <View style={[s.summaryRow, { flexWrap: "wrap", rowGap: 2 }]}>
        <View style={[s.dot, { backgroundColor: s.c.statusSuccess }]} />
        <Text style={s.board.resolvedTitle}>{t("inbox.responded")}</Text>
        <Text selectable numberOfLines={2} style={s.summaryTitle}>
          {view.title}
        </Text>
        {head ? <Text style={[s.board.muted, { marginLeft: "auto", flexShrink: 1 }]}>{head}</Text> : null}
      </View>
      {open ? (
        <AnsweredDetail s={s} t={t} target={target} view={view} framed fullBody={ask.questions ? undefined : fullBody} theme={theme} compact={compact} />
      ) : (
        <AnsweredLines s={s} t={t} view={view} />
      )}
    </>
  );
}

/** 撤回确认框里要撤的那件：卡片标题和逐题摘要（不露机器格式）。 */
export function ReopenAsk({ view, theme, compact }: { view: QuestionView } & Look) {
  const s = useQuestionStyles(theme, compact);
  const { t } = useLangT();
  return (
    <>
      <Text selectable style={s.summaryTitle}>{view.title}</Text>
      <AnsweredLines s={s} t={t} view={view} />
    </>
  );
}

/** 卡头的草稿签：这台设备上这件事的待答草稿填了多少。 */
export function AskBadge({ ask, theme, compact }: { ask: InboxAsk } & Look) {
  const s = useQuestionStyles(theme, compact);
  const { t } = useLangT();
  const draft = useDraft({ kind: "inbox", ask });
  const badge = askBadge({ t }, askCard(ask).questions, draft);
  return <Text style={badge.tone === "warn" ? s.chipWarn : s.chipAccent}>{badge.text}</Text>;
}

/**
 * 看板卡片上待答的一件：卡片标题（文字版不写，题名就是它）、最多 3 题（题号照草稿点亮，文字版那题带「开放」签）、
 * 两行背景预览（整卡背景说明，文字版取正文）。
 */
export function AskSummary({ ask, theme, compact }: { ask: InboxAsk } & Look) {
  const s = useQuestionStyles(theme, compact);
  const { t } = useLangT();
  const draft = useDraft({ kind: "inbox", ask });
  const card = askCard(ask);
  const single = !ask.questions;
  const shown = card.questions.slice(0, SUMMARY_QUESTIONS);
  const more = card.questions.length - shown.length;
  const background = single ? card.questions[0]?.detail : card.detail;
  return (
    <View style={{ gap: 7 }}>
      {single ? null : <Text selectable style={s.summaryTitle}>{card.title}</Text>}
      <View style={{ gap: 4 }}>
        {shown.map((question, index) => (
          <View key={question.id} style={s.summaryRow}>
            <QuestionNumber s={s} t={t} n={index + 1} on={isAnswered(draft, question.id)} />
            <Text selectable style={s.summaryText}>{question.title}</Text>
            {single ? <Text style={s.kind}>{t("questions.kind.text")}</Text> : null}
          </View>
        ))}
        {more > 0 ? <Text style={[s.board.muted, { paddingLeft: 38 }]}>{t("questions.moreQuestions", { count: more })}</Text> : null}
      </View>
      {background ? (
        <Text selectable numberOfLines={2} style={s.summaryBg}>
          {plain(background).replace(/\s*\n+\s*/g, " ")}
        </Text>
      ) : null}
    </View>
  );
}
