// 说明页末尾的「删除需求 / 删除步骤」灰字链接和确认框，删需求（client/req-rm-button.tsx）、删步（client/step-rm-button.tsx）共用这一个壳，各自只给两条 RPC、
// 护栏结果、词条命名空间、阻断码怎么说和删成后去哪。链接自己带左右下留白（跟正文左缘对齐），不给的项什么都不占。桌面悬停变红；
// 关联的会话在跑时禁用、不变红，桌面悬停、点一下都说为什么。确认框打开就取 pg 的预览：
// 删不了列原因、不给确认；删得了分段列连带删掉的步、删掉的事项、只移出关联的事项、附件怎么变，下面一个可不填的原因。
// 看板重取时被删的那项没了，链接连同确认框跟着卸掉，所以删除不走 useMutation 的回调（组件卸了就不调），用一段 async 跑完。
// 手机上 Modal 挪到看板外面画、读不到 BoardContext，框里把链接这层的看板上下文再提供一次。
import { Modal, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { Requirement } from "../shared/board";
import type { Problem } from "../shared/problem";
import type { RmAttachments } from "../shared/req-rm";
import type { PgLang } from "../shared/settings";
import { BOARD_KEY, STEP_KEY } from "./data";
import { useTip } from "./hover";
import { type I18n, pgLang, useI18n, useLang } from "./i18n";
import { quote } from "./i18n/format";
import { BoardContext, Spinner, useBoardContext } from "./parts";
import { problemText } from "./problem";
import type { PlanGuard } from "./req-rm";
import type { Styles } from "./style";
import { plain } from "./words";

/** 两份预览（shared/req-rm.ts、shared/step-rm.ts）共有的样子；删步没有 steps、阻断里的步没有 after。 */
export interface RmPreview {
  name: string;
  ok: boolean;
  blockers: { code: string; steps: { step: string; name: string; after?: string[] }[] }[];
  steps?: { step: string; name: string }[];
  inbox_delete: { id: string; resolved: boolean; prompt: string }[];
  inbox_unlink: { id: string; resolved: boolean; prompt: string; blocks: string[] }[];
  attachments?: RmAttachments;
  rev: string;
}

export interface RmSpec {
  /** 词条命名空间：requirement.rm、step.rm 各有 a11y、running、title、lead、blocked、nothing、sessions、done。 */
  scope: "requirement" | "step";
  project: string;
  /** 这一项的短名（预览的缓存键、悬停提示的键）和看板上的名字。 */
  id: string;
  title: string;
  guard: PlanGuard;
  preview(lang: PgLang): Promise<{ preview: RmPreview | null; error: Problem | null }>;
  remove(rev: string, why: string, lang: PgLang): Promise<{ ok: boolean; error: Problem | null }>;
  blockerText(i18n: I18n, code: string): string;
  /** 删成、看板重取完、框关了以后调（删之前那次渲染的，归属这类删完就查不到的已经记在里面）。 */
  landed(): void;
}

export function RmButton(spec: RmSpec) {
  const { scope, project, id, title, guard } = spec;
  const i18n = useI18n();
  const toast = useToast();
  const board = useBoardContext();
  const { styles, compact } = board;
  const [hovered, setHovered] = useState(false);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const running = guard === "run";
  const why = i18n.t(`${scope}.rm.running`);
  const tip = useTip(`${scope}-rm:${project}/${id}`, running ? why : "");
  const lit = hovered && !running;
  return (
    <>
      <Pressable
        ref={tip.ref}
        onHoverIn={() => {
          setHovered(true);
          if (running) tip.onHoverIn();
        }}
        onHoverOut={() => {
          setHovered(false);
          tip.onHoverOut();
        }}
        accessibilityRole="button"
        accessibilityLabel={i18n.t(`${scope}.rm.a11y`, { name: quote(i18n, title) })}
        accessibilityHint={running ? why : undefined}
        accessibilityState={{ disabled: running }}
        hitSlop={4}
        // 手机上留够点按的高度；宽度只到字为止，不让整行都能点
        style={[
          { alignSelf: "flex-start", justifyContent: "center", marginHorizontal: styles.body.padding, marginBottom: styles.body.padding },
          compact ? { minHeight: 36 } : null,
          running ? { opacity: 0.45 } : null,
        ]}
        // 在跑时不开确认框，弹一句为什么（手机上没有悬停）
        onPress={() => (running ? toast.show(why, { variant: "info" }) : setOpen(true))}
      >
        <Text style={[styles.small, lit ? { color: styles.p.dangerText, textDecorationLine: "underline" } : null]}>{i18n.t(`${scope}.rm.title`)}</Text>
      </Pressable>
      <Modal title={i18n.t(`${scope}.rm.title`)} open={open} onOpenChange={(next) => (next || busy ? null : setOpen(false))}>
        <Modal.Content>
          {open ? (
            <BoardContext.Provider value={board}>
              <RmBody spec={spec} busy={busy} setBusy={setBusy} onClose={() => setOpen(false)} />
            </BoardContext.Provider>
          ) : null}
        </Modal.Content>
      </Modal>
    </>
  );
}

function RmBody({ spec, busy, setBusy, onClose }: { spec: RmSpec; busy: boolean; setBusy(busy: boolean): void; onClose(): void }) {
  const { scope, project, id, title, guard } = spec;
  const i18n = useI18n();
  const toast = useToast();
  const { styles, data } = useBoardContext();
  const queries = useQueryClient();
  const lang = pgLang(useLang());
  const [reason, setReason] = useState("");
  const [failed, setFailed] = useState("");
  const preview = useQuery({
    queryKey: ["projectgarden", `${scope}-rm-preview`, project, id, lang],
    queryFn: () => spec.preview(lang),
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
  const view = preview.data?.preview ?? null;
  const loadError = preview.error ? preview.error.message : preview.data?.error ? problemText(i18n, preview.data.error) : null;
  const ready = !!view?.ok && !preview.isFetching && guard !== "run";

  const submit = async () => {
    if (!view || !ready || busy) return;
    const landed = spec.landed;
    setBusy(true);
    setFailed("");
    let reasonText: string | null = null;
    try {
      const result = await spec.remove(view.rev, reason, lang);
      if (!result.ok) reasonText = problemText(i18n, result.error) ?? "";
    } catch (caught) {
      reasonText = caught instanceof Error ? caught.message : String(caught);
    }
    if (reasonText !== null) {
      // 多半是清单刚变了（pg 按 rev 拒）：留在框里写原因，重取一份预览再确认；看板也照变了以后的重取
      setBusy(false);
      setFailed(i18n.t("requirement.rm.failed", { reason: reasonText }));
      void preview.refetch();
      void queries.invalidateQueries({ queryKey: BOARD_KEY });
      return;
    }
    await queries.invalidateQueries({ queryKey: BOARD_KEY });
    void queries.invalidateQueries({ queryKey: STEP_KEY });
    toast.show(i18n.t(`${scope}.rm.done`, { name: quote(i18n, title) }), { variant: "success" });
    setBusy(false);
    onClose();
    landed();
  };

  const names = nameIndex(data.project_details.find((p) => p.id === project));
  return (
    <>
      {view && !view.ok ? null : <Text style={styles.text}>{i18n.t(`${scope}.rm.lead`, { name: quote(i18n, view?.name ?? title) })}</Text>}
      {view ? (
        <PreviewList scope={scope} view={view} names={names} styles={styles} blockerText={spec.blockerText} />
      ) : loadError ? (
        <View style={{ gap: 8, alignItems: "flex-start" }}>
          <Text style={styles.warn}>{i18n.t("requirement.rm.loadFailed", { reason: loadError })}</Text>
          <Pressable accessibilityRole="button" style={styles.ghost} onPress={() => void preview.refetch()}>
            <Text style={styles.ghostText}>{i18n.t("requirement.rm.retry")}</Text>
          </Pressable>
        </View>
      ) : (
        <View style={[styles.row, { gap: 8 }]}>
          <Spinner />
          <Text style={styles.muted}>{i18n.t("requirement.rm.loading")}</Text>
        </View>
      )}
      {guard === "run" ? <Text style={styles.warn}>{i18n.t(`${scope}.rm.running`)}</Text> : null}
      {guard === "open" ? <Text style={styles.muted}>{i18n.t(`${scope}.rm.sessions`)}</Text> : null}
      {view?.ok ? (
        <View style={{ gap: 6 }}>
          <Text style={styles.name}>{i18n.t("requirement.rm.reason")}</Text>
          <TextInput
            value={reason}
            onChangeText={setReason}
            onSubmitEditing={() => void submit()}
            returnKeyType="done"
            editable={!busy}
            placeholder={i18n.t("requirement.rm.reasonPlaceholder")}
            placeholderTextColor={styles.iconMuted}
            accessibilityLabel={i18n.t("requirement.rm.reason")}
            style={styles.inboxInput}
          />
        </View>
      ) : null}
      {failed ? <Text style={styles.warn}>{failed}</Text> : null}
      <View style={[styles.row, { justifyContent: "flex-end", flexWrap: "wrap", gap: 8 }]}>
        <Pressable accessibilityRole="button" style={styles.ghost} disabled={busy} onPress={onClose}>
          <Text style={styles.ghostText}>{i18n.t("requirement.rm.cancel")}</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: !ready || busy, busy }}
          disabled={!ready || busy}
          style={[styles.button, styles.buttonDangerArmed, !ready || busy ? { opacity: 0.5 } : null]}
          onPress={() => void submit()}
        >
          <Text style={[styles.buttonText, styles.buttonDangerArmedText]}>{i18n.t(busy ? "requirement.rm.deleting" : "requirement.rm.confirm")}</Text>
        </Pressable>
      </View>
    </>
  );
}

/** 短名换成看板上的名字（需求标题、步名），对不上的照写短名。 */
type Names = (slug: string) => string;

function nameIndex(detail: { requirements: Requirement[]; fixes: { steps: { step: string; name: string }[] }; candidates: { steps: { step: string; name: string }[] } } | undefined): Names {
  const map = new Map<string, string>();
  for (const r of detail?.requirements ?? []) {
    map.set(r.req, r.title);
    for (const s of r.steps) map.set(s.step, s.name);
  }
  for (const s of [...(detail?.fixes.steps ?? []), ...(detail?.candidates.steps ?? [])]) map.set(s.step, s.name);
  return (slug) => map.get(slug) ?? slug;
}

/** 计划仓里的页面路径（requirements/、steps/ 下，含 done/）换成看板上的名字；对不上照写路径。 */
function pageName(names: Names, path: string): string {
  const slug = /^(?:requirements|steps)\/(?:done\/)?([^/]+)\.md$/.exec(path)?.[1];
  const name = slug ? names(slug) : path;
  return name === slug ? path : name;
}

/** 影响清单的段，词条在 requirement.rm 下（单复数两条）。 */
type SectionKey = "steps" | "inboxDelete" | "inboxUnlink" | "attachRemoved" | "attachKept" | "attachPlaceholders";

/** 删不了列原因；删得了分段列连带的（各段为空不画），都没有写一句。 */
function PreviewList({
  scope,
  view,
  names,
  styles,
  blockerText,
}: {
  scope: RmSpec["scope"];
  view: RmPreview;
  names: Names;
  styles: Styles;
  blockerText: RmSpec["blockerText"];
}) {
  const i18n = useI18n();
  const sep = i18n.t("common.punct.listSep");
  const join = (slugs: string[]) => slugs.map(names).join(sep);
  if (!view.ok)
    return (
      <Section title={i18n.t(`${scope}.rm.blocked`, { name: quote(i18n, view.name) })} styles={styles} warn>
        {view.blockers.map((b) => (
          <View key={b.code} style={{ gap: 2 }}>
            <Text style={styles.text}>{blockerText(i18n, b.code)}</Text>
            {b.steps.map((s) => (
              <Item key={s.step} styles={styles}>
                {s.after?.length ? i18n.t("requirement.rm.externalLine", { name: s.name, after: join(s.after) }) : s.name}
              </Item>
            ))}
          </View>
        ))}
      </Section>
    );
  const inbox = (item: { id: string; resolved: boolean; prompt: string }, extra?: string) => (
    <Item key={item.id} styles={styles} note={[item.resolved ? i18n.t("requirement.rm.handled") : null, extra].filter(Boolean).join(" · ")}>
      {plain(item.prompt).split("\n")[0] ?? ""}
    </Item>
  );
  const steps = view.steps ?? [];
  const files = view.attachments ?? { removed: [], kept: [], placeholders: [] };
  const sections: [SectionKey, number, ReactNode][] = [
    ["steps", steps.length, steps.map((s) => <Item key={s.step} styles={styles}>{s.name}</Item>)],
    ["inboxDelete", view.inbox_delete.length, view.inbox_delete.map((item) => inbox(item))],
    [
      "inboxUnlink",
      view.inbox_unlink.length,
      view.inbox_unlink.map((item) => inbox(item, i18n.t("requirement.rm.stillLinked", { names: join(item.blocks) }))),
    ],
    ["attachRemoved", files.removed.length, files.removed.map((path) => <Item key={path} styles={styles}>{path}</Item>)],
    [
      "attachKept",
      files.kept.length,
      files.kept.map((k) => (
        <Item key={k.path} styles={styles} note={i18n.t("requirement.rm.usedBy", { names: k.referenced_by.map((p) => pageName(names, p)).join(sep) })}>
          {k.path}
        </Item>
      )),
    ],
    ["attachPlaceholders", files.placeholders.length, files.placeholders.map((p) => <Item key={p} styles={styles}>{pageName(names, p)}</Item>)],
  ];
  const shown = sections.filter(([, count]) => count > 0);
  if (!shown.length) return <Text style={styles.muted}>{i18n.t(`${scope}.rm.nothing`)}</Text>;
  return (
    <>
      {shown.map(([key, count, items]) => (
        <Section key={key} title={i18n.t(`requirement.rm.${key}`, { count })} styles={styles}>
          {items}
        </Section>
      ))}
    </>
  );
}

function Section({ title, styles, warn, children }: { title: string; styles: Styles; warn?: boolean; children: ReactNode }) {
  return (
    <View style={{ gap: 4 }}>
      <Text style={[styles.name, { fontWeight: "600" }, warn ? { color: styles.p.dangerText } : null]}>{title}</Text>
      {children}
    </View>
  );
}

function Item({ styles, note, children }: { styles: Styles; note?: string; children: ReactNode }) {
  return (
    <Text style={[styles.text, { paddingLeft: 8 }]}>
      {"· "}
      {children}
      {note ? <Text style={styles.muted}>{`  ${note}`}</Text> : null}
    </Text>
  );
}
