// 附件的汇总：需求说明、步骤说明最上面的「附件」卡（默认展开、可收起）。提问卡的附件在 client/question-attachments.tsx。
// 需求页：图片和交互小样排网格，别的排文件行。步骤页：「本步附件」「所属需求附件」两组，所属需求那组可收起，手机上默认收起。
import { Icon } from "@getpaseo/plugin/client/ui";
import type { ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { type AttachmentLike, formatSize, sizeTotal, splitVisual } from "../shared/attachments";
import { type Layers, stepRowsOf } from "../shared/board";
import { AttachmentRow, AttachmentTile, useAttachmentScope } from "./attachment-cards";
import { Card } from "./card";
import { useI18n } from "./i18n";
import { useOpen } from "./memory";

/** 没有附件时共用的空清单（作用域按引用比较，不每次新建）。 */
export const NO_ATTACHMENTS: readonly AttachmentLike[] = [];

/** 一个项目在看板数据里的全部附件，按路径：正文引用了别的步、别的需求的附件时也认得出。 */
export function attachmentIndex(data: Layers, project: string): ReadonlyMap<string, AttachmentLike> {
  const detail = data.project_details.find((item) => item.id === project);
  const all = [...(detail?.requirements.flatMap((req) => req.attachments ?? []) ?? []), ...stepRowsOf(detail).flatMap((row) => row.attachments)];
  return new Map(all.map((item) => [item.path, item]));
}

/** 说明标签上的数：本页一共几个附件（步骤页含所属需求的）。 */
export function attachmentCount(own: readonly unknown[] | undefined, fromReq?: readonly unknown[]): number | undefined {
  const count = (own?.length ?? 0) + (fromReq?.length ?? 0);
  return count || undefined;
}

function Toggle({ open, label, right, onPress }: { open: boolean; label: ReactNode; right?: string; onPress(): void }) {
  const scope = useAttachmentScope()!;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: open }}
      onPress={onPress}
      style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, minHeight: 44 }}
    >
      {label}
      <View style={{ marginLeft: "auto", flexDirection: "row", alignItems: "center", gap: 6 }}>
        {right ? <Text style={scope.s.meta}>{right}</Text> : null}
        <Icon name={open ? "ChevronDown" : "ChevronRight"} size={16} color={scope.styles.p.mutedStrong} />
      </View>
    </Pressable>
  );
}

/**
 * 「附件」汇总卡。需求页给 own（需求的附件）；步骤页给 own（本步的）和 fromReq（所属需求的）。memoKey 记收展。
 * 两样都空不画。
 */
export function AttachmentSummary({ own, fromReq, memoKey }: { own: readonly AttachmentLike[]; fromReq?: readonly AttachmentLike[]; memoKey: string }) {
  const scope = useAttachmentScope()!;
  const i18n = useI18n();
  const [open, setOpen] = useOpen(`attachments:${memoKey}`, true);
  const [reqOpen, setReqOpen] = useOpen(`attachments-req:${memoKey}`, !scope.compact);
  if (!own.length && !fromReq?.length) return null;
  const right =
    fromReq === undefined
      ? i18n.t("attachments.summary.req", { count: own.length, size: formatSize(sizeTotal(own)) })
      : i18n.t("attachments.summary.step", { own: own.length, req: fromReq.length });
  const head = (
    <Toggle
      open={open}
      onPress={() => setOpen(!open)}
      right={right}
      label={
        <>
          <Icon name="Paperclip" size={16} color={scope.theme.colors.foreground} />
          <Text style={scope.styles.blockTitle}>{i18n.t("attachments.title")}</Text>
        </>
      }
    />
  );
  if (!open) return <Card styles={scope.styles}>{head}</Card>;
  if (fromReq === undefined) {
    const { tiles, rows } = splitVisual(own);
    return (
      <Card styles={scope.styles}>
        {head}
        <View style={{ paddingHorizontal: 12, paddingBottom: 12, gap: 8 }}>
          {tiles.length ? (
            <View style={scope.s.grid}>
              {tiles.map((item) => <AttachmentTile key={item.path} item={item} />)}
            </View>
          ) : null}
          {rows.map((item) => <AttachmentRow key={item.path} boxed item={item} sub={formatSize(item.size)} />)}
        </View>
      </Card>
    );
  }
  const group = (text: string) => <Text style={[scope.s.meta, { fontSize: 13 }]}>{text}</Text>;
  return (
    <Card styles={scope.styles}>
      {head}
      <View style={{ paddingHorizontal: 12, paddingBottom: 12, gap: 8 }}>
        {own.length ? group(i18n.t("attachments.groups.own", { count: own.length })) : null}
        {own.map((item) => <AttachmentRow key={item.path} boxed item={item} sub={formatSize(item.size)} />)}
        {fromReq.length ? (
          <View style={{ marginHorizontal: -12 }}>
            <Toggle
              open={reqOpen}
              onPress={() => setReqOpen(!reqOpen)}
              right={i18n.t(reqOpen ? "attachments.hide" : "attachments.show")}
              label={group(i18n.t("attachments.groups.req", { count: fromReq.length }))}
            />
          </View>
        ) : null}
        {reqOpen
          ? fromReq.map((item) => (
              <AttachmentRow key={item.path} boxed item={item} sub={`${i18n.t("attachments.fromReq")} · ${formatSize(item.size)}`} />
            ))
          : null}
      </View>
    </Card>
  );
}
