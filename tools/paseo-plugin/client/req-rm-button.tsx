// 需求栏头右上的「删除」和确认框（协议 shared/req-rm.ts，纯逻辑 client/req-rm.ts；文件名不跟它同名，免得 ./req-rm 认错）。
// 只给没开工的需求；关联的规划会话在跑时禁用，桌面悬停、点一下都说为什么。确认框打开就取 pg 的预览：删不了列原因、不给确认；删得了分三段列连带删掉的步、删掉的事项、
// 只移出关联的事项，下面一个可不填的原因。删成后等看板重取完再 go({ project })：桌面落到这个项目剩下的第一条需求，手机开项目页。
// 看板重取时这条需求没了，按钮连同确认框跟着卸掉，所以删除不走 useMutation 的回调（组件卸了就不调），用一段 async 跑完。
// 手机上 Modal 挪到看板外面画、读不到 BoardContext，框里把按钮这层的看板上下文再提供一次。
import { Modal, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { Requirement } from "../shared/board";
import { type ReqRmPreview, reqRmPreviewRpc, reqRmRpc } from "../shared/req-rm";
import { BOARD_KEY, STEP_KEY } from "./data";
import { useTip } from "./hover";
import { type I18n, pgLang, useI18n, useLang } from "./i18n";
import { quote } from "./i18n/format";
import { useLive } from "./livefeed";
import { BoardContext, Spinner, useBoardContext } from "./parts";
import { problemText } from "./problem";
import { type PlanGuard, planGuard, removable } from "./req-rm";
import { useRpcJob } from "./rpc";
import type { Styles } from "./style";
import { plain } from "./words";

const PREVIEW_KEY = ["projectgarden", "req-rm-preview"];

/** 栏头右上的「删除」：没开工的需求才画。 */
export function ReqRmButton({ project, requirement }: { project: string; requirement: Requirement }) {
  const show = removable(requirement);
  const guard = useLive((live) => (show ? planGuard(live, project, requirement) : "none"));
  return show ? <RmButton project={project} requirement={requirement} guard={guard} /> : null;
}

function RmButton({ project, requirement, guard }: { project: string; requirement: Requirement; guard: PlanGuard }) {
  const i18n = useI18n();
  const toast = useToast();
  const board = useBoardContext();
  const styles = board.styles;
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const running = guard === "run";
  const why = i18n.t("requirement.rm.running");
  const tip = useTip(`req-rm:${project}/${requirement.req}`, running ? why : "");
  return (
    <>
      <Pressable
        ref={tip.ref}
        onHoverIn={running ? tip.onHoverIn : undefined}
        onHoverOut={tip.onHoverOut}
        accessibilityRole="button"
        accessibilityLabel={i18n.t("requirement.rm.a11y", { name: quote(i18n, requirement.title) })}
        accessibilityHint={running ? why : undefined}
        accessibilityState={{ disabled: running }}
        hitSlop={4}
        // 跟栏头标题行一样高（24），有没有这个按钮栏头都不跳
        style={[styles.busy, { paddingVertical: 2 }, running ? { opacity: 0.45 } : styles.buttonDanger]}
        // 在跑时不开确认框，弹一句为什么（手机上没有悬停）
        onPress={() => (running ? toast.show(why, { variant: "info" }) : setOpen(true))}
      >
        <Text style={[styles.busyText, running ? null : styles.buttonDangerText]}>{i18n.t("requirement.rm.button")}</Text>
      </Pressable>
      <Modal title={i18n.t("requirement.rm.title")} open={open} onOpenChange={(next) => (next || busy ? null : setOpen(false))}>
        <Modal.Content>
          {open ? (
            <BoardContext.Provider value={board}>
              <RmBody project={project} requirement={requirement} guard={guard} busy={busy} setBusy={setBusy} onClose={() => setOpen(false)} />
            </BoardContext.Provider>
          ) : null}
        </Modal.Content>
      </Modal>
    </>
  );
}

function RmBody({
  project,
  requirement,
  guard,
  busy,
  setBusy,
  onClose,
}: {
  project: string;
  requirement: Requirement;
  guard: PlanGuard;
  busy: boolean;
  setBusy(busy: boolean): void;
  onClose(): void;
}) {
  const i18n = useI18n();
  const toast = useToast();
  const { styles, data, go } = useBoardContext();
  const queries = useQueryClient();
  const lang = pgLang(useLang());
  const getPreview = useRpcJob(reqRmPreviewRpc);
  const remove = useRpcJob(reqRmRpc);
  const [reason, setReason] = useState("");
  const [failed, setFailed] = useState("");
  const req = requirement.req;
  const preview = useQuery({
    queryKey: [...PREVIEW_KEY, project, req, lang],
    queryFn: () => getPreview({ project, req, lang }),
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
  const view = preview.data?.preview ?? null;
  const loadError = preview.error ? preview.error.message : preview.data?.error ? problemText(i18n, preview.data.error) : null;
  const ready = !!view?.ok && !preview.isFetching && guard !== "run";

  const submit = async () => {
    if (!view || !ready || busy) return;
    setBusy(true);
    setFailed("");
    let reasonText: string | null = null;
    try {
      const result = await remove({ project, req, rev: view.rev, why: reason, lang });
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
    toast.show(i18n.t("requirement.rm.done", { name: quote(i18n, requirement.title) }), { variant: "success" });
    setBusy(false);
    onClose();
    go({ project });
  };

  const names = nameIndex(data.project_details.find((p) => p.id === project));
  return (
    <>
      {view && !view.ok ? null : (
        <Text style={styles.text}>{i18n.t("requirement.rm.lead", { name: quote(i18n, view?.name ?? requirement.title) })}</Text>
      )}
      {view ? (
        <PreviewList view={view} names={names} styles={styles} />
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
      {guard === "run" ? <Text style={styles.warn}>{i18n.t("requirement.rm.running")}</Text> : null}
      {guard === "open" ? <Text style={styles.muted}>{i18n.t("requirement.rm.sessions")}</Text> : null}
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

/** 删不了列原因；删得了分三段列连带的（各段为空不画），都没有写一句。 */
function PreviewList({ view, names, styles }: { view: ReqRmPreview; names: Names; styles: Styles }) {
  const i18n = useI18n();
  const join = (slugs: string[]) => slugs.map(names).join(i18n.t("common.punct.listSep"));
  if (!view.ok)
    return (
      <Section title={i18n.t("requirement.rm.blocked", { name: quote(i18n, view.name) })} styles={styles} warn>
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
  if (!view.steps.length && !view.inbox_delete.length && !view.inbox_unlink.length)
    return <Text style={styles.muted}>{i18n.t("requirement.rm.nothing")}</Text>;
  return (
    <>
      {view.steps.length ? (
        <Section title={i18n.t("requirement.rm.steps", { count: view.steps.length })} styles={styles}>
          {view.steps.map((s) => (
            <Item key={s.step} styles={styles}>
              {s.name}
            </Item>
          ))}
        </Section>
      ) : null}
      {view.inbox_delete.length ? (
        <Section title={i18n.t("requirement.rm.inboxDelete", { count: view.inbox_delete.length })} styles={styles}>
          {view.inbox_delete.map((item) => inbox(item))}
        </Section>
      ) : null}
      {view.inbox_unlink.length ? (
        <Section title={i18n.t("requirement.rm.inboxUnlink", { count: view.inbox_unlink.length })} styles={styles}>
          {view.inbox_unlink.map((item) => inbox(item, i18n.t("requirement.rm.stillLinked", { names: join(item.blocks) })))}
        </Section>
      ) : null}
    </>
  );
}

function blockerText(i18n: I18n, code: string): string {
  if (code === "archived") return i18n.t("requirement.rm.archived");
  if (code === "started-steps") return i18n.t("requirement.rm.started");
  if (code === "external-dependents") return i18n.t("requirement.rm.external");
  return i18n.t("requirement.rm.otherBlocker", { code });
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
