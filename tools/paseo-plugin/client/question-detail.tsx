// 单题详情和整轮的弹窗：提问卡上点每题「详情」或说明、桌面胶囊弹层里点某题打开单题，弹层里点「展开整轮宽窗」打开整轮。
// 桌面宽屏是居中宽弹窗（client/dialog.tsx）：单题 660 宽、整轮 860 宽，高跟着内容、最高窗口高 85%（超了正文滚、顶栏底栏不动）；
// 手机是底部抽屉（SDK 的 Modal）。
// 单题：顶栏一行眉标「Q1 / 3 · 单选」和关闭；正文是题名（15 粗体主色）、不套框的说明（13.5 柔和次要色）、本题附件
// （client/question-attachments.tsx）、一道细线、选项（名 15 中粗主色，理由 12.5 浅次要色）、补充说明（默认收起）。
// 说明和理由拆块全露（client/question-text.tsx DetailText），不用 Paseo 的 Markdown（定不了字号字色）。附件开成文件标签时弹窗收起，草稿留着。
// 待答的：选项原地点选（选了不关窗），补充说明、开放题的回答原地写，草稿跟卡片和胶囊弹层是同一份（client/question-store.ts）；
// 底栏左边翻题，右边「完成」（关窗，草稿留着）和主色的「提交」（交完关窗）。已答、已关闭的回看原题是只读的，底栏只留「关闭」。
// 手机上翻题固定在抽屉顶部（标题下面、正文上面），跟底栏的提交分开，免得点错。
// 整轮：跟时间线卡片同一套题目和底栏（client/question-form.tsx QuestionPanel inDialog）；点某题「详情」在弹窗里原地切到单题，
// 顶栏左边「‹ 全部题目」、底栏「完成」都回到整轮。看板上点「答复」「修改」也开整轮（答给收件箱，文字版的正文照旧用 Paseo 的 Markdown 排，表格、路径链接都在）。
// 弹层里点开的要先收起弹层，所以弹窗不画在卡片里：时间线卡片、侧栏「项目」行和看板屏各挂一个宿主，打开时挑排最前的、看得见的那个画（owner）。
// 看不看得见要紧：窄窗网页端收起的侧栏是 display:none，在那里面开的底部抽屉会被 Paseo 当场收掉。
// 宿主一直挂着，顺带把提问卡草稿的设置交给 client/question-store.ts（client/memory.tsx useQuestionDraftSettings）：
// 弹层关了、换了界面，存草稿也拿得到新的 revision。
import type { PluginTheme } from "@getpaseo/plugin";
import { Modal, ScrollView } from "@getpaseo/plugin/client/ui";
import { type ReactNode, useEffect, useMemo, useRef } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import { useLangT } from "./i18n/hooks";
import { BoardMarkdown } from "./parts";
import { WideDialog } from "./dialog";
import { AskScope, QuestionAttachments } from "./question-attachments";
import { DetailText } from "./question-text";
import { useQuestionDraftSettings } from "./memory";
import {
  CloseButton,
  QuestionNote,
  QuestionNumber,
  QuestionOption,
  panelTitle,
  QuestionPanel,
  type Styles,
  type T,
  TOUCH,
  useQuestionStyles,
  useQuestionSubmit,
} from "./question-form";
import {
  answeredCount,
  backToQuestionRound,
  closeQuestionDetail,
  detailNav,
  draftFromReply,
  hostQuestionDetail,
  isAnswered,
  type QuestionDetail,
  type QuestionDraft,
  type QuestionTarget,
  type QuestionView,
  replyOf,
  stepQuestionDetail,
  submitLabel,
  toggleChoice,
  updateDraft,
  useDraft,
  useQuestionDetail,
} from "./question-store";

let hosts = 0;

/** 文字版那一题的正文：整段 Markdown。 */
const fullBody = (text: string) => <BoardMarkdown>{text}</BoardMarkdown>;

/** 网页端被 display:none 盖住的元素量不到任何盒子。原生端的弹窗不看宿主显没显示，一律算看得见。 */
function onScreen(node: unknown): boolean {
  const element = node as { getClientRects?(): { length: number } } | null;
  return Platform.OS !== "web" || !element?.getClientRects || element.getClientRects().length > 0;
}

/** 挂在时间线卡片、侧栏「项目」行和看板屏里：打开时挑中的那个（owner）画弹窗。 */
export function QuestionDetailHost({ theme, compact }: { theme: PluginTheme; compact: boolean }) {
  useQuestionDraftSettings();
  const id = useMemo(() => `question-host-${++hosts}`, []);
  const marker = useRef<View>(null);
  const detail = useQuestionDetail();
  useEffect(() => hostQuestionDetail(id, () => onScreen(marker.current)), [id]);
  // 量「看不看得见」用的空元素，不占版面
  return (
    <>
      <View ref={marker} style={{ position: "absolute" }} />
      {detail.owner === id ? <DetailDialog theme={theme} compact={compact} detail={detail} /> : null}
    </>
  );
}

function DetailDialog({ theme, compact, detail }: { theme: PluginTheme; compact: boolean; detail: QuestionDetail }) {
  const s = useQuestionStyles(theme, compact);
  const { t } = useLangT();
  const { round, target } = detail;
  if (!round || !target) return null;
  const question = round.questions[detail.index];
  const whole = detail.mode === "round";
  const eyebrow = whole
    ? panelTitle(t, target, round)
    : question
      ? t("questions.detailEyebrow", { n: detail.index + 1, total: round.questions.length, kind: t(`questions.kind.${question.kind}`) })
      : "";
  const body =
    !detail.open || !question ? null : whole ? (
      <QuestionPanel target={target} round={round} theme={theme} compact={compact} drawer={compact} inDialog fullBody={fullBody} />
    ) : detail.readonly ? (
      <ReadonlyDetail theme={theme} compact={compact} target={target} round={round} index={detail.index} />
    ) : (
      <PendingDetail theme={theme} compact={compact} target={target} round={round} index={detail.index} fromRound={detail.fromRound} />
    );
  if (compact)
    return (
      <Modal title={eyebrow} open={detail.open} onOpenChange={(open) => (open ? null : closeQuestionDetail())}>
        <Modal.Content scrollable={false} contentContainerStyle={{ padding: 0, gap: 0 }}>
          {body}
        </Modal.Content>
      </Modal>
    );
  if (!body) return null;
  // 整轮的卡头自带标题和关闭；单题另画一行顶栏
  return (
    <WideDialog theme={theme} maxWidth={whole ? 860 : 660} heightRatio={0.85} fitHeight label={t("questions.closeDetail")} onClose={closeQuestionDetail}>
      {whole ? null : (
        <View style={s.head}>
          {detail.fromRound ? (
            <Pressable accessibilityRole="button" style={s.plain} onPress={backToQuestionRound}>
              <Text style={s.plainText}>{t("questions.allQuestions")}</Text>
            </Pressable>
          ) : null}
          <Text numberOfLines={1} style={[s.plainText, { flexShrink: 1, fontVariant: ["tabular-nums"] }]}>{eyebrow}</Text>
          <View style={s.headRight}>
            <CloseButton s={s} t={t} onPress={closeQuestionDetail} />
          </View>
        </View>
      )}
      {body}
    </WideDialog>
  );
}

function PendingDetail({
  theme,
  compact,
  target,
  round,
  index,
  fromRound,
}: {
  theme: PluginTheme;
  compact: boolean;
  target: QuestionTarget;
  round: QuestionView;
  index: number;
  fromRound: boolean;
}) {
  const s = useQuestionStyles(theme, compact);
  const { t } = useLangT();
  const draft = useDraft(target);
  const { busy, send } = useQuestionSubmit(target);
  const reply = replyOf(round.questions, draft);
  const answered = answeredCount(round.questions, draft);
  return (
    <DetailBody
      s={s}
      t={t}
      theme={theme}
      compact={compact}
      target={target}
      round={round}
      index={index}
      draft={draft}
      edit={(change) => updateDraft(target, change)}
      actions={
        <>
          <Pressable accessibilityRole="button" style={compact ? [s.secondary, { flex: 1 }] : s.plain} onPress={fromRound ? backToQuestionRound : closeQuestionDetail}>
            <Text style={compact ? s.secondaryText : s.plainText}>{t("questions.done")}</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: !reply || busy, busy }}
            disabled={!reply || busy}
            style={[s.primary, !reply || busy ? s.off : null]}
            onPress={() => void send(reply).then((done) => done && closeQuestionDetail())}
          >
            <Text numberOfLines={1} style={s.primaryText}>{submitLabel({ t }, answered, round.questions.length, draft.note, target.kind === "inbox" && !!target.ask.edit)}</Text>
          </Pressable>
        </>
      }
    />
  );
}

function ReadonlyDetail({
  theme,
  compact,
  target,
  round,
  index,
}: {
  theme: PluginTheme;
  compact: boolean;
  target: QuestionTarget;
  round: QuestionView;
  index: number;
}) {
  const s = useQuestionStyles(theme, compact);
  const { t } = useLangT();
  const draft = useMemo(() => draftFromReply(round), [round]);
  return (
    <DetailBody
      s={s}
      t={t}
      theme={theme}
      compact={compact}
      target={target}
      round={round}
      index={index}
      draft={draft}
      actions={
        <Pressable accessibilityRole="button" style={compact ? [s.secondary, { flex: 1 }] : s.secondary} onPress={closeQuestionDetail}>
          <Text style={s.secondaryText}>{t("questions.closeDetail")}</Text>
        </Pressable>
      }
    />
  );
}

/** 正文和底栏：手机抽屉的高度由宿主定、撑满，翻题钉在顶上；桌面跟着内容高、收进弹窗的上限。都是正文自己滚、底栏钉底。 */
function DetailBody({
  s,
  t,
  theme,
  compact,
  target,
  round,
  index,
  draft,
  edit,
  actions,
}: {
  s: Styles;
  t: T;
  theme: PluginTheme;
  compact: boolean;
  target: QuestionTarget;
  round: QuestionView;
  index: number;
  draft: QuestionDraft;
  edit?: (change: (draft: QuestionDraft) => QuestionDraft) => void;
  actions: ReactNode;
}) {
  const question = round.questions[index]!;
  const chosen = draft.choices[question.id] ?? [];
  const nav = detailNav(index, round.questions.length);
  const pad = compact ? 16 : 24;
  const navButton = (label: string, delta: number, on: boolean) => (
    <Pressable accessibilityRole="button" accessibilityState={{ disabled: !on }} disabled={!on} style={[s.plain, compact ? { minHeight: TOUCH } : null, on ? null : s.off]} onPress={() => stepQuestionDetail(delta)}>
      <Text style={s.plainText}>{label}</Text>
    </Pressable>
  );
  const navGroup = nav.show ? (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4, justifyContent: "space-between" }}>
      {navButton(t("questions.prev"), -1, nav.prev)}
      <Text style={[s.plainText, { fontVariant: ["tabular-nums"] }]}>{t("questions.position", { n: index + 1, total: round.questions.length })}</Text>
      {navButton(t("questions.next"), 1, nav.next)}
    </View>
  ) : null;
  return (
    <View style={compact ? { flex: 1 } : { flexShrink: 1 }}>
      {compact && navGroup ? <View style={{ paddingHorizontal: pad - 8, borderBottomWidth: 1, borderBottomColor: s.c.border }}>{navGroup}</View> : null}
      <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ padding: pad, gap: 12 }} keyboardShouldPersistTaps="handled">
        <View style={s.qHead}>
          <QuestionNumber s={s} t={t} n={index + 1} on={isAnswered(draft, question.id)} />
          <Text selectable style={[s.qTitle, { flex: 1 }]}>{question.title}</Text>
        </View>
        {question.detail ? <DetailText s={s} text={question.detail} tone="detail" /> : null}
        <AskScope target={target} round={round} styles={s.board} theme={theme} compact={compact} inDialog>
          <QuestionAttachments items={question.attachments} />
        </AskScope>
        {question.kind === "text" ? null : (
          <>
            <View style={s.rule} />
            <View style={{ gap: 4 }}>
              {question.options.map((option) => (
                <QuestionOption
                  key={option.label}
                  s={s}
                  t={t}
                  question={question}
                  label={option.label}
                  recommended={option.recommended}
                  reason={option.reason ? <DetailText s={s} text={option.reason} tone="reason" /> : null}
                  on={chosen.includes(option.label)}
                  onPress={edit ? () => edit((d) => toggleChoice(d, question, option.label)) : undefined}
                />
              ))}
            </View>
          </>
        )}
        <QuestionNote s={s} t={t} question={question} draft={draft} edit={edit} />
      </ScrollView>
      <View style={[s.foot, { paddingHorizontal: pad }, compact ? { gap: 8 } : { flexDirection: "row", alignItems: "center", gap: 8 }]}>
        {compact ? null : navGroup}
        <View style={[{ flexDirection: "row", alignItems: "center", gap: 8 }, compact ? null : { marginLeft: "auto" }]}>{actions}</View>
      </View>
    </View>
  );
}
