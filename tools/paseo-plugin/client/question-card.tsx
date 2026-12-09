// 时间线里的提问卡（addTimelineRenderer 画 kind 为 pg-question-round 的插件条目，条目由服务端 pg_ask 写，shared/questions.ts）。
// 三态：待答的画完整的题目和按钮（client/question-form.tsx）；已回答的原地收成逐题摘要加总备注，
// 已关闭、被替代、口头答完、自动收起的只写状态（client/question-summary.tsx RoundSummary，跟看板的待消化共用）。
// 卡片也挂一个单题详情弹窗的宿主（client/question-detail.tsx），并把这一轮的新内容告诉开着的弹窗（交了、被替代就收起）。
// 服务端用同一个条目编号重写内容，卡片跟着原地换（提交后随即换成已答），客户端不自己记状态。
// 外框用插件那一套卡片（client/card.tsx），宽度跟时间线走（alignSelf: stretch）。
import type { PluginTimelineItemProps } from "@getpaseo/plugin/client";
import { useEffect, useMemo } from "react";
import type { QuestionRound } from "../shared/questions";
import { Card } from "./card";
import { QuestionDetailHost } from "./question-detail";
import { QuestionPanel } from "./question-form";
import { rememberRound, sessionTarget, syncQuestionDetail } from "./question-store";
import { RoundSummary } from "./question-summary";
import { makeStyles } from "./style";

type CardProps = PluginTimelineItemProps<QuestionRound>;

export function QuestionCard({ agentId, item, theme, layout }: CardProps) {
  const round = item.data;
  const styles = useMemo(() => makeStyles(theme, layout.compact), [theme, layout.compact]);
  // 弹层拿不到时间线数据：画过的待答轮次先记下来，点胶囊时不用再问服务端
  useEffect(() => {
    rememberRound(agentId, round);
    syncQuestionDetail(sessionTarget(agentId, round.round), round);
  }, [agentId, round]);
  return (
    <Card styles={styles} style={{ alignSelf: "stretch" }}>
      {round.state === "pending" ? (
        <QuestionPanel target={sessionTarget(agentId, round.round)} round={round} theme={theme} compact={layout.compact} />
      ) : (
        <RoundSummary agentId={agentId} round={round} theme={theme} compact={layout.compact} />
      )}
      <QuestionDetailHost theme={theme} compact={layout.compact} />
    </Card>
  );
}
