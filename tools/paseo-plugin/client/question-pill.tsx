// 输入框上方的胶囊「待答 N 题」（本机草稿都答了写「已填满 · 待提交」）：会话元数据 pg.ask 有待答轮次就挂，没了立刻撤。
// 胶囊要按会话逐个登记（addComposerPill，声明式的写法 0.19.1 还没有），由入口盯着会话列表增、改、撤，跟顶栏按钮一个做法（client/livefeed.ts）。
// N 是轮次的题数减去本机草稿已答的题数（看板上照题数）。顺手收掉不再待答的草稿（client/question-store.ts pruneDrafts）：
// 会话列表还没拉全（分页没补完、断线）时，列表里没有的会话说不准，它的草稿留着；存着的草稿读到以后才收（读到时草稿一变，这里再收一遍）。
// 点胶囊：手机（layout.compact）是底部抽屉，里面是跟时间线卡片同一份草稿的题目（client/question-form.tsx）；
// 桌面是 420×440 的弹层，只放题目进度导航：顶栏轮次标题、已答几题、收起，一题一行（题号、单行题名、本机草稿的摘要、›），
// 底栏「全部按推荐提交」（有推荐时）、「展开整轮宽窗」、主按钮。点某题开单题宽弹窗，点「展开整轮宽窗」开整轮宽弹窗，
// 都由卡片或侧栏「项目」行挂的宿主画（client/question-detail.tsx）。开之前一律先 close() 弹层、同一帧再开：
// 弹层不收就开，网页端一直重画、整页卡死（探路 12-07）；弹层内容里也不画 RN 的 Modal。
// 宿主的容器不限高，根节点自己限高才能卡头吸顶、按钮吸底：桌面 408（440 扣掉宿主两层上下内边距 32），手机 0.8 × 窗口高 − 96。
import type { PluginButtonContentProps, PluginButtonIconProps, PluginButtonRegistration, PluginClientContext } from "@getpaseo/plugin/client";
import type { PluginTheme } from "@getpaseo/plugin";
import { Icon, ScrollView } from "@getpaseo/plugin/client/ui";
import { useEffect, useState } from "react";
import { Pressable, Text, useWindowDimensions, View } from "react-native";
import { type PendingQuestion, questionRoundRpc, type QuestionRound } from "../shared/questions";
import type { I18n } from "./i18n";
import { useLangT } from "./i18n/hooks";
import { askOf, pendingAsk } from "./live";
import { liveNow, subscribeLive, useLive } from "./livefeed";
import { QuestionHead, QuestionNumber, QuestionPanel, SmallButton, useQuestionStyles, useQuestionSubmit } from "./question-form";
import {
  answeredCount,
  drawerHeight,
  hasRecommendation,
  knownRound,
  navRows,
  openQuestionDetail,
  openQuestionRound,
  pillLook,
  POPOVER_H,
  pruneDrafts,
  readDraft,
  recommendedReply,
  sessionTarget,
  rememberRound,
  replyOf,
  submitLabel,
  subscribeDrafts,
  useDraft,
} from "./question-store";
import { useRpcJob } from "./rpc";

type T = Pick<I18n, "t">;

/** 胶囊前的待答点（主题的提醒色，跟卡头的点一样）。 */
function PillDot({ theme, size }: PluginButtonIconProps) {
  const d = Math.max(6, Math.round(size / 2));
  return <View style={{ width: d, height: d, borderRadius: d / 2, backgroundColor: theme.colors.statusWarning }} />;
}

/** 弹层、抽屉的内容：这一轮先用卡片画过记下的，没有再问服务端；这一轮不再待答（交了、关了、被替代）就自己收起。 */
function QuestionPopover(props: PluginButtonContentProps) {
  const { theme, layout, close } = props;
  const agentId = props.context === "agent" ? props.agentId : "";
  const pending = useLive((live) => (live.ready ? (askOf(live.agents.get(agentId) ?? {}) ?? null) : undefined));
  const s = useQuestionStyles(theme, layout.compact);
  const { t } = useLangT();
  const get = useRpcJob(questionRoundRpc);
  const height = useWindowDimensions().height;
  const [fetched, setFetched] = useState<QuestionRound | null>(null);
  const [failed, setFailed] = useState(false);
  const want = pending?.round ?? null;
  const known = want === null ? undefined : knownRound(agentId, want);
  useEffect(() => {
    if (want === null || known || fetched?.round === want) return;
    let live = true;
    get({ agentId })
      .then((out) => {
        if (!live) return;
        if (out.round) rememberRound(agentId, out.round);
        setFetched(out.round);
        setFailed(!out.round);
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [agentId, want, known, fetched?.round, get]);
  useEffect(() => {
    if (pending === null) close();
  }, [pending, close]);
  const round = known ?? (fetched?.round === want ? fetched : null);
  if (!round || round.state !== "pending")
    return (
      <View style={s.question}>
        <Text style={s.muted}>{t(failed || pending === null ? "questions.gone" : "questions.loading")}</Text>
      </View>
    );
  if (!layout.compact) return <QuestionNav agentId={agentId} round={round} theme={theme} close={close} />;
  return <QuestionPanel target={sessionTarget(agentId, round.round)} round={round} theme={theme} compact drawer maxHeight={drawerHeight(height)} onCollapse={close} />;
}

/** 桌面弹层里的题目进度导航；开宽弹窗前先收起弹层。 */
function QuestionNav({ agentId, round, theme, close }: { agentId: string; round: QuestionRound; theme: PluginTheme; close(): void }) {
  const s = useQuestionStyles(theme, false);
  const { t } = useLangT();
  const target = sessionTarget(agentId, round.round);
  const draft = useDraft(target);
  const { busy, send } = useQuestionSubmit(target);
  const total = round.questions.length;
  const answered = answeredCount(round.questions, draft);
  const reply = replyOf(round.questions, draft);
  const open = (show: () => void) => {
    close();
    show();
  };
  return (
    <View style={{ maxHeight: POPOVER_H, alignSelf: "stretch" }}>
      <QuestionHead
        s={s}
        dot={s.c.statusWarning}
        title={round.title}
        badge={t("questions.progress", { answered, total })}
        right={<SmallButton s={s} text={t("questions.collapse")} onPress={close} />}
      />
      <ScrollView style={{ flexShrink: 1 }}>
        {navRows({ t }, round.questions, draft).map((row, index) => (
          <Pressable
            key={round.questions[index]!.id}
            accessibilityRole="button"
            style={({ pressed }) => [s.navRow, index ? s.navRule : null, pressed ? s.navRowOn : null]}
            onPress={() => open(() => openQuestionDetail(target, round, index, false))}
          >
            <QuestionNumber s={s} t={t} n={index + 1} on={row.answered} />
            <View style={s.navText}>
              <Text numberOfLines={1} style={s.navTitle}>{row.title}</Text>
              <Text numberOfLines={1} style={[s.navSummary, row.answered ? null : s.navTodo]}>{row.summary}</Text>
            </View>
            <Icon name="ChevronRight" size={16} color={s.c.foregroundMuted} />
          </Pressable>
        ))}
      </ScrollView>
      <View style={s.foot}>
        <View style={{ flexDirection: "row", gap: 8 }}>
          {hasRecommendation(round.questions) ? (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled: busy, busy }}
              disabled={busy}
              style={[s.secondary, { flex: 1, paddingHorizontal: 12 }, busy ? s.off : null]}
              onPress={() => void send(recommendedReply(round.questions, draft))}
            >
              <Text numberOfLines={1} style={s.secondaryText}>
                <Text style={s.tick}>{"✓ "}</Text>
                {t("questions.submitRecommended")}
              </Text>
            </Pressable>
          ) : null}
          <Pressable accessibilityRole="button" style={[s.secondary, { flex: 1, paddingHorizontal: 12 }]} onPress={() => open(() => openQuestionRound(target, round))}>
            <Text numberOfLines={1} style={s.secondaryText}>{t("questions.expandRound")}</Text>
          </Pressable>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: !reply || busy, busy }}
          disabled={!reply || busy}
          style={[s.primary, !reply || busy ? s.off : null]}
          onPress={() => void send(reply)}
        >
          <Text numberOfLines={1} style={s.primaryText}>{submitLabel({ t }, answered, total, draft.note)}</Text>
        </Pressable>
      </View>
    </View>
  );
}

/** 入口调：每个有待答轮次的会话一个胶囊，字跟着草稿变；返回撤掉全部胶囊的清理。 */
export function showQuestionPills(client: PluginClientContext, i18n: T): () => void {
  const shown = new Map<string, { registration: PluginButtonRegistration; look: string }>();
  const sync = () => {
    const live = liveNow();
    if (!live.ready) return;
    pruneDrafts((id) => pendingAsk(live, id));
    const want = new Map<string, { workspaceId: string; pending: PendingQuestion }>();
    for (const agent of live.agents.values()) {
      const pending = askOf(agent);
      if (pending && agent.workspaceId) want.set(agent.id, { workspaceId: agent.workspaceId, pending });
    }
    for (const [id, item] of shown)
      if (!want.has(id)) {
        item.registration.remove();
        shown.delete(id);
      }
    for (const [agentId, { workspaceId, pending }] of want) {
      const look = pillLook(i18n, pending, readDraft(sessionTarget(agentId, pending.round)));
      const key = JSON.stringify(look);
      const item = shown.get(agentId);
      if (item) {
        if (item.look !== key) item.registration.update(look);
        item.look = key;
        continue;
      }
      const registration = client.addComposerPill({
        id: "ask",
        workspaceId,
        agentId,
        button: { ...look, icon: PillDot, behavior: { kind: "popover", Content: QuestionPopover } },
      });
      shown.set(agentId, { registration, look: key });
    }
  };
  sync();
  const offLive = subscribeLive(sync);
  const offDrafts = subscribeDrafts(sync);
  return () => {
    offLive();
    offDrafts();
    for (const item of shown.values()) item.registration.remove();
    shown.clear();
  };
}
