// 提问卡的附件：整轮公共附件（题目上面一组）和每题的附件（说明下面）。时间线卡片、桌面单题和整轮宽弹窗、窄屏详情抽屉、
// 已答和已关闭卡「展开详情」里画；手机胶囊抽屉和桌面题号导航弹层不画。每条带「草稿」和类型胶囊；查回来不在的出虚线条
// （草稿换了机器是「仅原设备可见」）。卡内直览（shared/attachments.ts cardPreview、cardInline）：网页端 5 MiB 以内的位图和 SVG、
// 手机应用 1 MiB 以内的位图出清晰图（client/attachment-cards.tsx ClearImage，一组排成一个折行的行，宽屏相邻竖图自然两列），
// 64 KiB 以内的文字出约 15 行节选（Markdown 排版，别的等宽）；HTML、PDF 和超限的出紧凑条。
// 先等状态查回来是 ok 再取内容（本机旧卡引用的草稿大多已不在），原生端每张卡直出的位图有预算。
// 点开：图片进看图浮窗（client/attachment-lightbox.tsx）；别的在会话的卡上、Paseo 0.19+ 开进这个会话工作区的内置文件标签
// （client/attachment-open.ts），开不了的、看板上的答复走插件自己的预览。
import type { PluginTheme } from "@getpaseo/plugin";
import { useAgent } from "@getpaseo/plugin/client";
import { createContext, type ReactNode, useContext, useMemo } from "react";
import { ActivityIndicator, Platform, Pressable, Text, type TextStyle, View } from "react-native";
import {
  type AttachmentLike, type AttachmentStatus, CARD_TEXT_LINES, cardInline, cardPreview, fileTabWorkspace, formatSize, IMAGE_GAP, isDraftPath,
  isMarkdown, type PathSet,
} from "../shared/attachments";
import {
  AttachmentContext, AttachmentRow, ClearImage, DraftChip, NoticeBar, OpenAction, openLabel, TypeChip, useAttachmentScope, useAvailableWidth,
} from "./attachment-cards";
import { canOpenTabs, openAttachment, useOpening } from "./attachment-open";
import { AttachmentScope } from "./attachment-preview";
import { useAttachmentStatus, usePreview } from "./attachments-store";
import { Card, cardStyle } from "./card";
import { useI18n } from "./i18n";
import { PlainMarkdown } from "./parts";
import type { QuestionTarget } from "./question-store";
import type { Styles } from "./style";

interface AskValue {
  /** 整轮附件此刻在不在（没查回来是 undefined）。 */
  status: ReadonlyMap<string, AttachmentStatus> | undefined;
  /** 能卡内直览的（档位加原生端预算）。 */
  inline: PathSet;
}

const AskContext = createContext(null as AskValue | null);

interface AskRound {
  project?: string;
  attachments?: readonly AttachmentLike[];
  questions: readonly { attachments?: readonly AttachmentLike[] }[];
}

/**
 * 提问卡外面包一层附件作用域：轮里带了附件（时间线里这样的轮带着项目）才包。
 * inDialog：画在详情或整轮弹窗里，开成文件标签时收起弹窗；窄屏的弹窗是宿主的 Modal，预览也用宿主的。
 */
export function AskScope({
  target,
  round,
  styles,
  theme,
  compact,
  inDialog = false,
  children,
}: {
  target: QuestionTarget;
  round: AskRound;
  styles: Styles;
  theme: PluginTheme;
  compact: boolean;
  inDialog?: boolean;
  children: ReactNode;
}) {
  const project = round.project;
  const web = Platform.OS === "web";
  const list = useMemo(() => [...(round.attachments ?? []), ...round.questions.flatMap((question) => question.attachments ?? [])], [round]);
  const status = useAttachmentStatus(project, list.map((item) => item.path));
  const gone = useMemo(() => new Set([...(status.data?.values() ?? [])].filter((item) => item.status !== "ok").map((item) => item.path)), [status.data]);
  // 只认这张卡所在会话的工作区；看板上的答复没有
  const agentWorkspace = useAgent(target.kind === "session" ? target.agentId : "", (agent) => agent?.workspaceId);
  const workspace = fileTabWorkspace(canOpenTabs(), target.kind === "session" ? agentWorkspace : null);
  const busy = useOpening(project);
  const opener = useMemo(
    () => (project && workspace ? (item: AttachmentLike) => openAttachment({ project, path: item.path, workspaceId: workspace, fromDetail: inDialog }) : undefined),
    [project, workspace, inDialog],
  );
  const ask = useMemo(() => ({ status: status.data, inline: cardInline(list, web) }), [status.data, list, web]);
  if (!project || !list.length) return <>{children}</>;
  return (
    <AttachmentScope
      project={project}
      list={list}
      gone={gone}
      hosted={inDialog && compact}
      busy={busy}
      tab={!!workspace}
      lightbox
      opener={opener}
      styles={styles}
      theme={theme}
      compact={compact}
    >
      <AskContext.Provider value={ask}>{children}</AskContext.Provider>
    </AttachmentScope>
  );
}

/** 一组附件：round 是整轮公共的（一张卡，带小标题，有草稿时右边写「草稿仅留本机…」）；不给是一道题的，排在说明下面。 */
export function QuestionAttachments({ items, round }: { items: readonly AttachmentLike[] | undefined; round?: boolean }) {
  const ask = useContext(AskContext);
  return ask && items?.length ? <AskList ask={ask} items={items} round={round} /> : null;
}

function AskList({ ask, items, round }: { ask: AskValue; items: readonly AttachmentLike[]; round?: boolean }) {
  const scope = useAttachmentScope()!;
  const i18n = useI18n();
  const [available, measure] = useAvailableWidth();
  // 这一组里点开的图只在组内前后切：公共附件和每道题的各是一组
  const grouped = useMemo(() => ({ ...scope, open: (item: AttachmentLike) => scope.open(item, items) }), [scope, items]);
  // 一个折行的行：图卡自己定占半行还是整行，别的占整行
  const one = (item: AttachmentLike) => {
    const status = ask.status?.get(item.path)?.status;
    const full = (node: ReactNode) => <View key={item.path} style={{ width: "100%" }}>{node}</View>;
    if (status === "missing") return full(<NoticeBar icon="FileX" text={i18n.t("attachments.notFound", { path: item.path })} />);
    if (status === "unavailable-local-draft") return full(<NoticeBar icon="FileX" text={`${item.name} · ${i18n.t("attachments.unavailable")}`} />);
    const shape = status === "ok" && ask.inline.has(item.path) ? cardPreview(item, scope.web) : "row";
    if (shape === "image") return <InlineImage key={item.path} item={item} available={available} />;
    return full(shape === "text" ? <InlineText item={item} /> : <AttachmentRow boxed item={item} sub={formatSize(item.size)} />);
  };
  const rows = (
    <AttachmentContext.Provider value={grouped}>
      <View onLayout={measure} style={{ flexDirection: "row", flexWrap: "wrap", gap: IMAGE_GAP }}>
        {items.map(one)}
      </View>
    </AttachmentContext.Provider>
  );
  if (!round) return rows;
  return (
    <Card styles={scope.styles} padded>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
        <Text style={scope.s.meta}>{i18n.t("attachments.groups.round", { count: items.length })}</Text>
        {items.some((item) => isDraftPath(item.path)) ? (
          <Text style={[scope.s.meta, { marginLeft: "auto" }]}>{i18n.t("attachments.draftNote")}</Text>
        ) : null}
      </View>
      {rows}
    </Card>
  );
}

/** 直览卡的底栏：名字、胶囊、大小和「查看大图 ›」这类。 */
function Foot({ item, shape }: { item: AttachmentLike; shape: "image" | "text" }) {
  const scope = useAttachmentScope()!;
  return (
    <>
      <View style={[scope.s.titleLine, { flex: 1, minWidth: 0 }]}>
        <Text numberOfLines={1} style={scope.s.name}>{item.name}</Text>
        <DraftChip path={item.path} />
        <TypeChip path={item.path} />
        <Text style={scope.s.meta}>{formatSize(item.size)}</Text>
      </View>
      <OpenAction item={item} shape={shape} />
    </>
  );
}

/** 文字直览卡：上面是节选，下面是底栏；整张能点。 */
function InlineCard({ item, children }: { item: AttachmentLike; children: ReactNode }) {
  const scope = useAttachmentScope()!;
  const i18n = useI18n();
  const busy = !!scope.busy?.has(item.path);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${item.name} ${openLabel(i18n, scope, item, "text")}`}
      accessibilityState={{ busy, disabled: busy }}
      disabled={busy}
      onPress={() => scope.open(item)}
      style={cardStyle(scope.styles)}
    >
      {children}
      <View style={scope.s.foot}>
        <Foot item={item} shape="text" />
      </View>
    </Pressable>
  );
}

function InlineImage({ item, available }: { item: AttachmentLike; available: number }) {
  return (
    <ClearImage item={item} available={available} label="">
      <Foot item={item} shape="image" />
    </ClearImage>
  );
}

// 网页端整张卡是 button 元素，浏览器默认文字居中；排出来的 Markdown 是网页块元素，会跟着居中，这里拉回左对齐
const markdownBox: TextStyle = { maxHeight: CARD_TEXT_LINES * 22, overflow: "hidden", textAlign: "left" };

/** 文字节选：只取前 CARD_TEXT_LINES 行；Markdown 排出来的再限一次高（长行折出来的也算）。 */
function InlineText({ item }: { item: AttachmentLike }) {
  const scope = useAttachmentScope()!;
  const i18n = useI18n();
  const { data, error, retry } = usePreview(scope.project, item, "plain", scope.web);
  const head = useMemo(() => data?.value.split("\n").slice(0, CARD_TEXT_LINES).join("\n") ?? "", [data]);
  let body: ReactNode;
  if (error) {
    body = (
      <Pressable accessibilityRole="button" onPress={retry}>
        <Text style={scope.s.muted}>{`${i18n.t("attachments.failed", { error })} · ${i18n.t("attachments.retry")}`}</Text>
      </Pressable>
    );
  } else if (!data) {
    body = <ActivityIndicator color={scope.styles.p.mutedStrong} />;
  } else if (isMarkdown(item.path)) {
    body = (
      <View style={markdownBox}>
        <PlainMarkdown>{head}</PlainMarkdown>
      </View>
    );
  } else {
    body = <Text numberOfLines={CARD_TEXT_LINES} style={scope.s.mono}>{head}</Text>;
  }
  return (
    <InlineCard item={item}>
      <View style={{ paddingHorizontal: 12, paddingVertical: 10 }}>{body}</View>
    </InlineCard>
  );
}
