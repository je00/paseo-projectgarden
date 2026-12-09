// 正文混排：SDK 的 <Markdown> 没有图片和链接的钩子，带附件引用的正文按块切开（shared/attachments.ts splitBody），
// 每块照旧交给 Markdown（引用改写成加粗字、图片拿掉），块后按出现先后出卡：图片出图卡，别的出紧凑预览卡，已清理的出占位条。
// 引用的路径先在作用域的 known（本页加同一项目别处的附件）里找，找不到再查一次状态；真不在的出占位条，不出裂图。
import { Fragment, type ReactNode, useMemo } from "react";
import { View } from "react-native";
import { type AttachmentLike, type BodyCard, plainLabel, splitBody } from "../shared/attachments";
import { AttachmentRow, ImageCard, NoticeBar, useAttachmentScope } from "./attachment-cards";
import { useAttachmentStatus } from "./attachments-store";
import { useI18n } from "./i18n";

/** markdown 把一块原文画出来（BoardMarkdown 传进来，这里不引 parts.tsx）。 */
export function AttachedBody({ text, markdown }: { text: string; markdown(text: string): ReactNode }) {
  const scope = useAttachmentScope()!;
  const parts = useMemo(() => splitBody(text), [text]);
  const unknown = parts.flatMap((part) => part.cards).filter((card) => card.kind !== "removed" && !scope.known.has(card.path));
  const status = useAttachmentStatus(scope.project, unknown.map((card) => card.path));
  return (
    <View style={{ gap: 10 }}>
      {parts.map((part, index) => (
        <Fragment key={index}>
          {part.markdown.trim() ? markdown(part.markdown) : null}
          {part.cards.map((card, at) => (
            <Card key={`${at}:${card.path}`} card={card} checked={status.isFetched || status.isError} found={status.data?.get(card.path)?.attachment ?? null} />
          ))}
        </Fragment>
      ))}
    </View>
  );
}

function Card({ card, checked, found }: { card: BodyCard; checked: boolean; found: AttachmentLike | null }) {
  const scope = useAttachmentScope()!;
  const i18n = useI18n();
  const label = plainLabel(card.label);
  if (card.kind === "removed") return <NoticeBar text={i18n.t("attachments.removed", { label: label || card.path })} detail={card.path} />;
  const item = scope.known.get(card.path) ?? found;
  if (!item) return checked ? <NoticeBar icon="FileX" text={i18n.t("attachments.notFound", { path: card.path })} /> : null;
  if (card.kind === "image") return <ImageCard item={item} label={label} />;
  return <AttachmentRow boxed item={item} title={label || item.name} />;
}
