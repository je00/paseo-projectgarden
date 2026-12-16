// 「发布」段入口卡和待发布清单栏头的「发布」（两处同一个动作）：没有发布会话时是主按钮，点了走统一派发确认框（列受影响的目标和待发布的步）；
// 这个项目的发布会话在跑时原地换成灰框的「发布中」，停在提问卡或等批准时换成警告色的「等你回话」，点了进那个会话。
// 状态只认插件派的发布会话（标签 pg.kind 是 release）：终端里手跑 pg release 不显示。会话停了（本轮结束、空闲）按钮回到「发布」，
// 点了由确认框先问去看它还是再派一个（client/dispatch.tsx）。
import { useMemo } from "react";
import { type GestureResponderEvent, Pressable, Text } from "react-native";
import { sessionReservation } from "../shared/board";
import { useDispatchBusy } from "./dispatch";
import { useI18n } from "./i18n";
import { heldBy, sessionLook } from "./live";
import { useLive } from "./livefeed";
import { actionLabel, projectName, useActionPrefetch, useBoardContext } from "./parts";
import { releaseListIn } from "./release-list";
import { busyActionLabel } from "./words";

export function ReleaseButton({ project }: { project: string }) {
  const i18n = useI18n();
  const board = useBoardContext();
  const { styles } = board;
  const reservation = useMemo(() => sessionReservation({ kind: "release", project }), [project]);
  const session = useLive((snapshot) => sessionLook(snapshot, heldBy(snapshot, reservation).holder?.agentId));
  const pending = useDispatchBusy(board.dispatchStore, session ? null : reservation);
  const intent = useActionPrefetch(session ? null : "release", project, undefined, board.prefetch);
  if (session) {
    const wait = session.state === "wait";
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={i18n.t(wait ? "common.live.replyA11y" : "common.live.goA11y", { title: session.title ?? session.id })}
        hitSlop={6}
        style={wait ? [styles.button, styles.buttonWarn] : styles.busy}
        onPress={(event: GestureResponderEvent) => {
          event.stopPropagation();
          board.openAgent(session.id, wait);
        }}
      >
        <Text numberOfLines={1} style={wait ? [styles.buttonText, styles.buttonWarnText] : styles.busyText}>
          {wait ? i18n.t("common.waiting.reply") : busyActionLabel(i18n, "release")}
        </Text>
      </Pressable>
    );
  }
  const label = actionLabel(i18n, "release");
  const where = projectName(board.data, project);
  return (
    <Pressable
      {...intent}
      accessibilityRole="button"
      accessibilityLabel={i18n.t("parts.button.a11y", { action: label, where })}
      accessibilityState={{ disabled: pending, busy: pending }}
      disabled={pending}
      style={[styles.button, styles.buttonPrimary, pending ? { opacity: 0.5 } : null]}
      onPress={(event: GestureResponderEvent) => {
        event.stopPropagation();
        const list = releaseListIn(board.data.project_details.find((p) => p.id === project));
        board.dispatch({ kind: "release", label, project, where, reservation, release: list.groups });
      }}
    >
      <Text numberOfLines={1} style={[styles.buttonText, styles.buttonPrimaryText]}>
        {label}
      </Text>
    </Pressable>
  );
}
