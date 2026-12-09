// 收件箱在看板上的入口：「办完」确认框（备注可不写）、待消化的「修改」「撤回」，和待消化的卡片、列表、栏头的「消化」。
// 等你答复的「答复」「修改」开主会话那张提问卡（client/screens.tsx 分流，client/question-form.tsx 交），这里只画它在待消化里的摘要
// （client/question-summary.tsx）和撤回。提交只写计划仓（client/data.ts useInboxWrite），不起会话、不给会话发消息。
// 开着哪件、等你去办的草稿在 client/inbox-store.ts 的外部 store 里。
// 排版分宽窄（照探路实测）：宽屏是按内容长高的居中弹窗，事项区限高自己滚，输入框打开就聚焦；窄屏是宿主给的定高底部抽屉
// （吸附在屏高 65%、90% 两档，插件改不了高），事项区照字长高、太长自己滚，输入框和按钮在底栏、按钮钉底，输入框撑满中间
// 剩下的地方（事项短时不留一大片空白），不自动聚焦（一聚焦抽屉整个被顶上去，手机上一弹键盘就挡住事项）。
import { Modal, ScrollView, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { type ReactNode, useRef, useState, useSyncExternalStore } from "react";
import { Platform, Pressable, Text, type TextInput as NativeTextInput, useWindowDimensions, View } from "react-native";
import type { InboxItem, Layers } from "../shared/board";
import { Card } from "./card";
import { bodyScrollable } from "./confirm";
import { useInboxWrite } from "./data";
import { useLast } from "./dispatch";
import { type I18n, useI18n } from "./i18n";
import { clock } from "./i18n/format";
import {
  afterReopen,
  answeredView,
  askOf,
  currentOf,
  discussWhat,
  draftKey,
  formTitle,
  type InboxAsk,
  type InboxStore,
  initialText,
  promptHeight,
  REPLY_BOX,
  reopenText,
  resolvedNote,
  savedText,
  submission,
  submitLabel,
} from "./inbox-store";
import { ActionButton, actionLabel, BoardMarkdown, ColumnHead, DiscussButton, discussFrom, projectName, useBoardContext } from "./parts";
import { ReopenAsk, ResolvedAsk } from "./question-summary";
import { problemText } from "./problem";
import type { Styles } from "./style";
import { useBoxHeight } from "./textbox";
import { plain } from "./words";

/** 答复弹窗和撤回的确认框，几种页面各放一份（screens.tsx useFrame）。 */
export function InboxModals({ store, styles, compact }: { store: InboxStore; styles: Styles; compact: boolean }) {
  const i18n = useI18n();
  const shown = useSyncExternalStore(store.subscribe, store.get, store.get);
  const form = useLast(shown.form);
  const reopen = useLast(shown.reopen);
  return (
    <>
      <Modal title={form ? formTitle(i18n, form) : ""} open={shown.form !== null} onOpenChange={(open) => (open ? null : store.close())}>
        {form ? (
          <InboxForm key={shown.seq} ask={form} store={store} styles={styles} compact={compact} />
        ) : (
          <Modal.Content>{null}</Modal.Content>
        )}
      </Modal>
      <Modal title={i18n.t("inbox.reopen")} open={shown.reopen !== null} onOpenChange={(open) => (open ? null : store.closeReopen())}>
        {reopen ? <ReopenBody ask={reopen} store={store} styles={styles} compact={compact} /> : <Modal.Content>{null}</Modal.Content>}
      </Modal>
    </>
  );
}

function Buttons({ children }: { children: ReactNode }) {
  return <View style={{ flexDirection: "row", justifyContent: "flex-end", alignItems: "center", gap: 8 }}>{children}</View>;
}

/** 等你去办的办完、改备注：所属位置、事项全文、多行输入框、按钮行。 */
function InboxForm({ ask, store, styles, compact }: { ask: InboxAsk; store: InboxStore; styles: Styles; compact: boolean }) {
  const i18n = useI18n();
  const board = useBoardContext();
  const toast = useToast();
  const write = useInboxWrite();
  const key = draftKey(ask);
  const [text, setText] = useState(() => initialText(store, ask));
  // 重开时光标挪到末尾：只在打开时给一次，动过就交还给输入框（受控的光标会打断输入法）
  const [selection, setSelection] = useState(() => (text ? { start: text.length, end: text.length } : undefined));
  const [focused, setFocused] = useState(false);
  const input = useRef<NativeTextInput>(null);
  const box = useBoxHeight(input, text, REPLY_BOX);
  const windowHeight = useWindowDimensions().height;
  const wide = bodyScrollable(Platform.OS, compact);
  const placeholder = i18n.t("inbox.notePlaceholder");

  const change = (next: string) => {
    setText(next);
    store.keep(key, next);
  };
  const submit = () => {
    write.mutate(submission(ask, text), {
      onSuccess: (result) => {
        if (result.ok) {
          store.drop(key);
          store.close();
          toast.show(savedText(i18n, ask), { variant: "success" });
          return;
        }
        // 多半是这件事刚变过：草稿留着，照重取的看板对这件事现在的样子。还在等这一步的，弹窗换成新版本和新全文，
        // 看过再交；已经不在了（别处处理了、撤回了、消化了），关窗
        const open = store.get().form;
        if (!open || draftKey(open) !== key) return;
        const now = currentOf(result.board, ask);
        if (!now) {
          store.close();
          toast.error(i18n.t("inbox.gone"));
          return;
        }
        if (now.rev !== ask.rev || now.prompt !== ask.prompt) store.retarget({ ...ask, ...now });
        toast.error(i18n.t("inbox.failed", { reason: problemText(i18n, result.error) ?? i18n.t("inbox.unknownReason") }));
      },
      onError: (error) => toast.error(i18n.t("inbox.failed", { reason: error.message })),
    });
  };

  const where = <Text style={styles.muted}>{ask.where}</Text>;
  const prompt = <BoardMarkdown>{ask.prompt}</BoardMarkdown>;
  const field = (
    <TextInput
      ref={input}
      multiline
      value={text}
      onChangeText={change}
      onContentSizeChange={box.onContentSizeChange}
      onLayout={box.onLayout}
      selection={selection}
      onSelectionChange={() => (selection ? setSelection(undefined) : null)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      autoFocus={wide}
      placeholder={placeholder}
      placeholderTextColor={styles.iconMuted}
      accessibilityLabel={placeholder}
      style={[styles.inboxInput, wide ? { height: box.height } : { minHeight: box.height, flexGrow: 1 }, focused ? styles.inboxInputOn : null]}
    />
  );
  const discuss = () => {
    store.close();
    discussFrom(board, i18n, ask, text.trim() || null);
  };
  const buttons = (
    <Buttons>
      <Pressable accessibilityRole="button" style={[styles.ghost, { marginRight: "auto" }]} onPress={discuss}>
        <Text style={styles.ghostText}>{actionLabel(i18n, "discuss")}</Text>
      </Pressable>
      <Pressable accessibilityRole="button" style={styles.ghost} onPress={() => store.close()}>
        <Text style={styles.ghostText}>{i18n.t("inbox.cancel")}</Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled: write.isPending, busy: write.isPending }}
        style={[styles.button, styles.buttonPrimary, write.isPending ? { opacity: 0.5 } : null]}
        disabled={write.isPending}
        onPress={submit}
      >
        <Text style={[styles.buttonText, styles.buttonPrimaryText]}>{submitLabel(i18n, ask)}</Text>
      </Pressable>
    </Buttons>
  );

  if (wide)
    return (
      <Modal.Content>
        {where}
        <ScrollView style={{ maxHeight: promptHeight(windowHeight), flexGrow: 0 }}>{prompt}</ScrollView>
        {field}
        {buttons}
      </Modal.Content>
    );
  return (
    <Modal.Content scrollable={false} contentContainerStyle={{ padding: 0, gap: 0 }}>
      <ScrollView style={{ flexGrow: 0, flexShrink: 1 }} contentContainerStyle={{ padding: 24, gap: 12 }}>
        {where}
        {prompt}
      </ScrollView>
      <View style={{ flexGrow: 1, paddingHorizontal: 24, paddingVertical: 12, gap: 8, borderTopWidth: 1, borderTopColor: styles.rule.backgroundColor }}>
        {field}
        {buttons}
      </View>
    </Modal.Content>
  );
}

/**
 * 撤回先确认一句：写的答复会清掉（撤回成功后放回草稿，再点「答复」时还在）。下面带上要撤的那件事和答复原文（提问卡是逐题摘要），
 * 看清撤的是哪件；窄屏抽屉定高，这样也不只剩一句话和一大片空白。
 */
function ReopenBody({ ask, store, styles, compact }: { ask: InboxAsk; store: InboxStore; styles: Styles; compact: boolean }) {
  const i18n = useI18n();
  const { theme } = useBoardContext();
  const toast = useToast();
  const write = useInboxWrite();
  const windowHeight = useWindowDimensions().height;
  const fail = (reason: string) => toast.error(i18n.t("inbox.failed", { reason }));
  const sentence = <Text style={styles.text}>{i18n.t(reopenText(ask))}</Text>;
  const quote = (
    <View style={{ gap: 8, paddingLeft: 12, borderLeftWidth: 3, borderLeftColor: styles.rule.backgroundColor }}>
      <Text style={styles.muted}>{ask.where}</Text>
      {ask.kind === "ask" ? (
        <ReopenAsk view={answeredView(ask)} theme={theme} compact={compact} />
      ) : (
        <>
          <BoardMarkdown>{ask.prompt}</BoardMarkdown>
          {ask.edit?.response ? (
            <>
              <Text style={styles.muted}>{i18n.t("inbox.note")}</Text>
              <BoardMarkdown>{ask.edit.response}</BoardMarkdown>
            </>
          ) : null}
        </>
      )}
    </View>
  );
  const buttons = (
    <Buttons>
      <Pressable accessibilityRole="button" style={styles.ghost} onPress={() => store.closeReopen()}>
        <Text style={styles.ghostText}>{i18n.t("inbox.cancel")}</Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled: write.isPending, busy: write.isPending }}
        style={[styles.button, styles.buttonPrimary, write.isPending ? { opacity: 0.5 } : null]}
        disabled={write.isPending}
        onPress={() =>
          write.mutate(
            { op: "reopen", project: ask.project, inbox: ask.inbox, rev: ask.rev },
            {
              onSuccess: (result) => {
                // 被拒多半是这件事刚变过：关掉确认框，卡片已照重取的看板画
                if (!result.ok) {
                  store.closeReopen();
                  return fail(problemText(i18n, result.error) ?? i18n.t("inbox.unknownReason"));
                }
                afterReopen(store, ask);
                store.closeReopen();
                toast.show(i18n.t(ask.kind === "ask" ? "inbox.reopenedAskToast" : "inbox.reopenedToast"), { variant: "success" });
              },
              onError: (error) => fail(error.message),
            },
          )
        }
      >
        <Text style={[styles.buttonText, styles.buttonPrimaryText]}>{i18n.t("inbox.reopen")}</Text>
      </Pressable>
    </Buttons>
  );

  if (bodyScrollable(Platform.OS, compact))
    return (
      <Modal.Content>
        {sentence}
        <ScrollView style={{ maxHeight: promptHeight(windowHeight), flexGrow: 0 }}>{quote}</ScrollView>
        {buttons}
      </Modal.Content>
    );
  // 窄屏抽屉定高：按钮紧跟在内容下面，内容长了自己滚、按钮停在底边，不被挤出去
  return (
    <Modal.Content scrollable={false} contentContainerStyle={{ padding: 0, gap: 0 }}>
      <ScrollView style={{ flexGrow: 0, flexShrink: 1 }} contentContainerStyle={{ padding: 24, paddingBottom: 12, gap: 12 }}>
        {sentence}
        {quote}
      </ScrollView>
      <View style={{ paddingHorizontal: 24, paddingBottom: 12 }}>{buttons}</View>
    </Modal.Content>
  );
}

/** 文字版那一题的正文：整段 Markdown。 */
const markdown = (text: string) => <BoardMarkdown>{text}</BoardMarkdown>;

/** 一件待消化的事挂在哪：点的需求、步的名字；没点的写「待消化」。 */
function whereOf(i18n: I18n, item: InboxItem): string {
  return item.refs.map((ref) => ref.name).join(" · ") || i18n.t("common.noun.resolved");
}

/** 需求页、步骤详情里折着的待消化卡片，事项和答复各露几行。 */
const FOLD_LINES = 3;

/**
 * 折着时去掉 Markdown 记号只露头几行（照行截，不会切半行字）；下面垫一份不限行、高为零藏起来的量全文多高，
 * 比露出的高才算「有折起来的」，报给卡片决定要不要放「展开全文」。展开就是原样的 Markdown。
 */
function Clip({ text, folded, onOver, styles }: { text: string; folded: boolean; onOver(over: boolean): void; styles: Styles }) {
  if (!folded) return <BoardMarkdown>{text}</BoardMarkdown>;
  const flat = plain(text).replace(/\n{2,}/g, "\n");
  const shown = FOLD_LINES * styles.text.lineHeight;
  return (
    <View>
      <Text numberOfLines={FOLD_LINES} style={styles.text}>
        {flat}
      </Text>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ height: 0, overflow: "hidden" }}>
        <Text style={styles.text} onLayout={(event) => onOver(event.nativeEvent.layout.height > shown + 1)}>
          {flat}
        </Text>
      </View>
    </View>
  );
}

/**
 * 一件待消化的事：「已答复」或「已办完」、点的需求或步、处理时刻；事项、答复或备注；右下「修改」「撤回」。
 * 已答复的（文字版也摆成一题）是提问卡的逐题摘要，左下「展开详情」回看原题（client/question-summary.tsx ResolvedAsk）。
 * 已办完的：待消化页全文不折叠（那页是给人核对原话的）；需求页、步骤详情传 foldable，事项和备注只露头几行，
 * 有藏起来的字才在左下放「展开全文」，免得一件长的把下面的步骤推出首屏。
 */
export function ResolvedCard({ item, project, foldable = false }: { item: InboxItem; project: string; foldable?: boolean }) {
  const i18n = useI18n();
  const { styles, askInbox, askReopen, theme, compact } = useBoardContext();
  const [open, setOpen] = useState(false);
  const [over, setOver] = useState({ prompt: false, response: false });
  const ask = item.kind === "ask";
  const where = whereOf(i18n, item);
  const edit = askOf(item, project, where, true);
  const head = [...item.refs.map((ref) => ref.name), item.resolved_at === null ? null : clock(i18n, item.resolved_at)]
    .filter(Boolean)
    .join(" · ");
  const what = plain(item.prompt).split("\n")[0] ?? "";
  const folded = foldable && !open;
  const mark = (part: "prompt" | "response") => (now: boolean) => setOver((was) => (was[part] === now ? was : { ...was, [part]: now }));
  const todo = (
    <>
      <View style={[styles.cardHead, { flexWrap: "wrap", rowGap: 2 }]}>
        <Text style={styles.resolvedTitle}>{i18n.t("inbox.done")}</Text>
        {head ? <Text style={[styles.muted, { flexShrink: 1 }]}>{head}</Text> : null}
      </View>
      <Clip text={item.prompt} folded={folded} onOver={mark("prompt")} styles={styles} />
      {item.response ? (
        <>
          <Text style={styles.muted}>{i18n.t("inbox.note")}</Text>
          <Clip text={item.response} folded={folded} onOver={mark("response")} styles={styles} />
        </>
      ) : (
        <Text style={styles.muted}>{i18n.t("inbox.noNote")}</Text>
      )}
    </>
  );
  const toggle = ask ? ["questions.hideDetails", "questions.showDetails"] as const : ["inbox.fold", "inbox.unfold"] as const;
  return (
    <Card styles={styles} padded>
      {ask ? <ResolvedAsk ask={edit} view={answeredView(edit)} head={head} open={open} fullBody={markdown} theme={theme} compact={compact} /> : todo}
      <Buttons>
        {ask || (foldable && (open || over.prompt || over.response)) ? (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: open }}
            style={[styles.ghost, { marginRight: "auto" }]}
            onPress={() => setOpen(!open)}
          >
            <Text style={styles.ghostText}>{i18n.t(open ? toggle[0] : toggle[1])}</Text>
          </Pressable>
        ) : null}
        <DiscussButton project={project} inbox={item.id} what={discussWhat(edit)} ghost />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={i18n.t("inbox.a11yEdit", { what })}
          style={styles.ghost}
          onPress={() => askInbox(edit)}
        >
          <Text style={styles.ghostText}>{i18n.t("inbox.edit")}</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={i18n.t("inbox.a11yReopen", { what })}
          style={styles.ghost}
          onPress={() => askReopen(edit)}
        >
          <Text style={styles.ghostText}>{i18n.t("inbox.reopen")}</Text>
        </Pressable>
      </Buttons>
    </Card>
  );
}

function resolvedItems(data: Layers, project: string): InboxItem[] {
  return data.project_details.find((p) => p.id === project)?.resolved.items ?? [];
}

/** 待消化页的栏头显示已答复和已办完的件数，右边的「消化」按钮在有规划会话时指向该会话。 */
export function ResolvedHead({ project }: { project: string }) {
  const i18n = useI18n();
  const { data, compact } = useBoardContext();
  const items = resolvedItems(data, project);
  const sub = items.length ? resolvedNote(i18n, items) : undefined;
  return (
    <ColumnHead
      eyebrow={i18n.t("common.group.other")}
      // 手机上页头已经写着「待消化」
      title={compact && sub ? null : i18n.t("common.noun.resolved")}
      sub={sub}
      right={items.length ? <ActionButton action={{ id: "digest" }} project={project} where={projectName(data, project)} /> : null}
    />
  );
}

/** 待消化页：全部待消化的事，最近处理的在前（照 pg 给的先后）。 */
export function ResolvedList({ project }: { project: string }) {
  const i18n = useI18n();
  const { data, styles } = useBoardContext();
  const items = resolvedItems(data, project);
  if (!items.length) return <Text style={styles.hint}>{i18n.t("inbox.empty")}</Text>;
  return (
    <View style={styles.groups}>
      {items.map((item) => (
        <ResolvedCard key={item.id} item={item} project={project} />
      ))}
    </View>
  );
}

/** 需求页、步骤详情里关联的待消化的事（短名到项目的待消化里取全文）。 */
export function resolvedById(data: Layers, project: string, ids: readonly string[]): InboxItem[] {
  const items = resolvedItems(data, project);
  return ids.flatMap((id) => items.filter((item) => item.id === id));
}
