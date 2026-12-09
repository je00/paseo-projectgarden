// 候选页（需求层「其他」里的「候选」那一栏）：栏头右上「分流」派一个规划会话把「待分流」逐条过一遍、按最新主干重过「待决策」
// （种类 triage，开场白在 server/guard.ts；只剩待决策时按钮叫「重新分流」）；下面「待决策」「待分流」两组。「待决策」每条一行名字、一行会话的建议和理由，带「立项」「修补」「删除」：
// 「立项」跟想法区同一个动作（起规划会话，种类 promote，带候选短名），「修补」排进零碎修补、「删除」直接删，都不起会话、不确认
// （client/triage-store.ts）；会话建议的那个按钮实心。分流的判断规则写在规则技能里，这里不重复。
import { useToast } from "@getpaseo/plugin/client/ui";
import { type ReactNode, useState, useSyncExternalStore } from "react";
import { type GestureResponderEvent, Pressable, Text, View } from "react-native";
import { type CandidateRow, type SessionReservation, sessionReservation, type TriageSuggestion } from "../shared/board";
import { levelOf } from "../shared/models";
import type { CandidateAct } from "../shared/triage";
import { useTriageCalls } from "./data";
import { stepLook } from "./detail";
import { useDispatchBusy } from "./dispatch";
import { useTip } from "./hover";
import { type I18n, useI18n } from "./i18n";
import { heldBy, type Holder } from "./live";
import { useHeld, useLive } from "./livefeed";
import { ActionButton, Group, Level, OnBar, projectName, Square, useBoardContext } from "./parts";
import { failureText } from "./problem";
import { paneHolds } from "./sections";
import { gradeText } from "./texts";
import { type ShownGroups, shownGroups, triageButton, triageStore } from "./triage-store";
import { busyActionLabel, CANDIDATE_STEPS } from "./words";

/** 一个项目此刻画的两组（点过修补、删除还在等的不画）；「其他」分区候选那一行也照它写条数。 */
export function useShownGroups(project: string): ShownGroups {
  const { data } = useBoardContext();
  const hidden = useSyncExternalStore(triageStore.subscribe, triageStore.get, triageStore.get);
  return shownGroups(
    data.project_details.find((p) => p.id === project),
    hidden,
    project,
  );
}

/** 栏头右上的「分流」「重新分流」，在跑时「分流中」；画哪个照 triageButton（正在立项的待决策不算）。 */
export function TriageButton({ project }: { project: string }) {
  const board = useBoardContext();
  const i18n = useI18n();
  const groups = useShownGroups(project);
  const holder = useHeld(sessionReservation({ kind: "triage", project })).holder;
  const promoting = useLive((snapshot) =>
    groups.needsDecision
      .filter((row) => heldBy(snapshot, sessionReservation({ kind: "promote", project, candidate: row.step })).holder)
      .map((row) => row.step),
  );
  const state = triageButton(!!holder, groups, new Set(promoting));
  if (!state) return null;
  return (
    <ActionButton
      action={{ id: "triage" }}
      project={project}
      where={projectName(board.data, project)}
      label={state === "retriage" ? i18n.t("triage.retriage") : undefined}
    />
  );
}

/**
 * 两组：「待决策」在上（等你点），「待分流」在下（一行一步，跟别处的步一样点了开这一步；行由调用方画，照 client/requirement.tsx）。
 * lead 是顶上等你的卡片。两组都空时写 none。
 */
export function CandidateGroups({
  project,
  lead,
  line,
  none,
}: {
  project: string;
  lead: ReactNode;
  line(step: CandidateRow): ReactNode;
  none: ReactNode;
}) {
  const i18n = useI18n();
  const { styles } = useBoardContext();
  const { needsTriage, needsDecision } = useShownGroups(project);
  if (!needsTriage.length && !needsDecision.length)
    return (
      <>
        {lead ? <View style={styles.groups}>{lead}</View> : null}
        {none}
      </>
    );
  return (
    <View style={styles.groups}>
      {lead}
      <Group title={i18n.t("triage.needsDecision")} count={needsDecision.length} dot="blue">
        {needsDecision.map((step) => (
          <DecisionRow key={step.step} project={project} step={step} />
        ))}
      </Group>
      <Group title={i18n.t("triage.needsTriage")} count={needsTriage.length} dot="gray">
        {needsTriage.map(line)}
      </Group>
    </View>
  );
}

/** 「建议修补：理由」：会话没写理由时只写建议。 */
function suggestionText(i18n: I18n, suggestion: TriageSuggestion, reason: string): string {
  const head = i18n.t(`triage.suggest.${suggestion}`);
  return reason.trim() ? `${head}${i18n.t("common.punct.colon")}${reason.trim()}` : head;
}

/**
 * 「待决策」的一条：第一行方块、名字、难度；第二行建议和理由（写全，不截），三个按钮跟在后面（窄了整排挪到下一行，靠右）。
 * 点行的别处开这一步。这条正在立项时「立项」变「立项中」（点了去看会话），「修补」「删除」先不能点。
 */
function DecisionRow({ project, step }: { project: string; step: CandidateRow }) {
  const i18n = useI18n();
  const { styles, go, selection } = useBoardContext();
  const on = paneHolds(selection, project, step.step);
  const suggested = step.triage?.suggestion ?? null;
  const said = step.triage ? suggestionText(i18n, step.triage.suggestion, step.triage.reason) : null;
  const level = levelOf(step.difficulty);
  const grade = gradeText(i18n, step);
  // 这条候选派过、在跑的立项会话（标签 pg.candidate 是它）
  const reservation = sessionReservation({ kind: "promote", project, candidate: step.step });
  const holder = useHeld(reservation).holder;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[step.name, said].filter(Boolean).join(i18n.t("common.punct.colon"))}
      accessibilityState={{ selected: on }}
      style={[styles.cardRow, { gap: 5 }, on ? styles.lineOn : null]}
      onPress={() => go({ project, req: CANDIDATE_STEPS, step: step.step })}
    >
      <OnBar on={on} />
      <View style={styles.stepHead}>
        <Square kind={stepLook(i18n, step, []).square} />
        <Text numberOfLines={2} style={[styles.name, { flex: 1, minWidth: 0 }]}>
          {step.name}
        </Text>
        {level ? <Level n={level} p={styles.p} size="sm" label={grade} /> : null}
      </View>
      <View style={[styles.stepBelow, { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 10, rowGap: 6 }]}>
        <Text style={[styles.small, { flexGrow: 1, flexShrink: 1, flexBasis: 160, lineHeight: 17 }, on ? { color: styles.mutedOn } : null]}>
          {said}
        </Text>
        <View style={{ flexDirection: "row", gap: 6, marginLeft: "auto" }}>
          <PromoteButton project={project} step={step} solid={suggested === "promote"} holder={holder} reservation={reservation} />
          <ActButton project={project} step={step} act="fix" solid={suggested === "fix"} disabled={!!holder} />
          <ActButton project={project} step={step} act="delete" solid={suggested === "delete"} disabled={!!holder} />
        </View>
      </View>
    </Pressable>
  );
}

/** 三个按钮共用的框：建议的那个实心主题主色，别的描边。 */
function Choice({
  label,
  tip,
  a11y,
  solid,
  disabled,
  onPress,
  tipKey,
}: {
  label: string;
  tip: string;
  a11y: string;
  solid: boolean;
  disabled: boolean;
  onPress(): void;
  tipKey: string;
}) {
  const { styles } = useBoardContext();
  const [hovered, setHovered] = useState(false);
  const hint = useTip(tipKey, tip);
  const fill = solid ? { backgroundColor: styles.p.accent, borderColor: styles.p.accent } : null;
  return (
    <Pressable
      ref={hint.ref}
      accessibilityRole="button"
      accessibilityLabel={a11y}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onHoverIn={() => {
        setHovered(true);
        hint.onHoverIn();
      }}
      onHoverOut={() => {
        setHovered(false);
        hint.onHoverOut();
      }}
      style={[
        styles.outline,
        fill,
        hovered && !disabled ? (solid ? { opacity: 0.88 } : styles.outlineHover) : null,
        disabled ? { opacity: 0.5 } : null,
      ]}
      onPress={(event: GestureResponderEvent) => {
        event.stopPropagation();
        hint.onHoverOut();
        onPress();
      }}
    >
      <Text numberOfLines={1} style={[styles.outlineText, solid ? { color: styles.p.accentForeground } : null]}>
        {label}
      </Text>
    </Pressable>
  );
}

/**
 * 「立项」：派这个项目的规划会话，把这条候选立成需求再追问（照想法区的「立项」）。这个项目已经有别的规划会话在跑时不弹框，
 * 提示先去看它（服务端照样拦）；这条候选派过的会话停着、候选还在时，弹框先问去看它还是再派一个。
 */
function PromoteButton({ project, step, solid, holder, reservation }: {
  project: string;
  step: CandidateRow;
  solid: boolean;
  holder: Holder | null;
  reservation: SessionReservation;
}) {
  const i18n = useI18n();
  const board = useBoardContext();
  const { styles } = board;
  const pending = useDispatchBusy(board.dispatchStore, holder ? null : reservation);
  if (holder) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={i18n.t("parts.button.holder", { title: holder.title ?? "" })}
        style={styles.busy}
        onPress={(event: GestureResponderEvent) => {
          event.stopPropagation();
          board.openAgent(holder.agentId);
        }}
      >
        <Text numberOfLines={1} style={styles.busyText}>
          {busyActionLabel(i18n, "promote")}
        </Text>
      </Pressable>
    );
  }
  const label = i18n.t("common.action.promote");
  return (
    <Choice
      label={label}
      tip={i18n.t("triage.tip.promote")}
      a11y={i18n.t("triage.a11y.promote", { name: step.name })}
      solid={solid}
      disabled={pending}
      tipKey={`candidate-promote:${project}/${step.step}`}
      onPress={() => board.dispatch({
        kind: "promote",
        label,
        project,
        candidate: step.step,
        reservation,
        where: step.name,
      })}
    />
  );
}

const FAILED = { fix: "triage.fixFailed", delete: "triage.deleteFailed" } as const satisfies Record<CandidateAct, string>;

/** 「修补」「删除」：直接办，不确认；没办成这条回到原处，提示原因。 */
function ActButton({ project, step, act, solid, disabled }: { project: string; step: CandidateRow; act: CandidateAct; solid: boolean; disabled: boolean }) {
  const i18n = useI18n();
  const calls = useTriageCalls();
  const toast = useToast();
  return (
    <Choice
      label={i18n.t(`triage.${act}`)}
      tip={i18n.t(`triage.tip.${act}`)}
      a11y={i18n.t(`triage.a11y.${act}`, { name: step.name })}
      solid={solid}
      disabled={disabled}
      tipKey={`candidate-${act}:${project}/${step.step}`}
      onPress={() => {
        void triageStore.act(calls, project, step.step, act).then((failure) => {
          if (failure) toast.error(i18n.t(FAILED[act], { reason: failureText(i18n, failure) }));
        });
      }}
    />
  );
}
