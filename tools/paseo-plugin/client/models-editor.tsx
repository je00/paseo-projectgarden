// 「模型表」页点一格弹出来改（client/models.tsx 用）：上面写这一格的问题，项目表写本机默认那格和「撤回」，本机默认表里
// 四个跟上级的格自定义过时给「恢复跟随规划 / 兜底」；中间是选模型器（client/modelpicker.tsx，桌面分栏、窄屏手风琴）；
// 再下面权限一行（审查格没有）：「跟随（模式名）」，往后是这一家的模式，换家自动回到「跟随」；跟的是哪一格写在提示里。
// 窄屏、手机的抽屉固定高：按钮以上包进滚动区，量出可视高和上下几行，剩下的给选模型器（最矮 COMPACT_PICKER_MIN），
// 放得下跟撑满一样，放不下正文滚、按钮钉底；不用 flex 撑，网页端在滚动区里 flex 会照整张模型表的高度撑开。
// 存：模型变了写模型表（models.set），权限变了写设置里这张表这一格的覆写（client/models-view.ts 判写什么）。
import { Modal, ScrollView, SettingsSelect, useToast } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { type LayoutChangeEvent, Pressable, Text, useWindowDimensions, View } from "react-native";
import { type Cached, type Cell, type Offered, PARENT_ROW, type RowProblem, type RowValue, type RowView } from "../shared/models";
import { type ModeSettings, NO_MODES, withCellMode } from "../shared/modes";
import { useModelSet } from "./data";
import { useI18n } from "./i18n";
import { ModelPicker } from "./modelpicker";
import { completeValue, type Editing, type ModeChoice, type ModeHandle, modeChoice, modelChanged, rowChain, savedMode } from "./models-view";
import { chooseIn, fitPickerHeight, pickerHeight } from "./picker";
import { problemText } from "./problem";
import type { Styles } from "./style";
import { Tag } from "./tag";
import { problemNote, rowName, sentence, valueLabel } from "./texts";

/**
 * 桌面弹框里除了选模型器、上面几行（有误那句、本机默认或恢复跟随那行）和权限那一行，还占的：标题、按钮行和留白
 * （1440×900 实测 159，留一点余量）。上面几行和权限行照量出来的高加行间距；还没量出来先照一行估（HEAD_GUESS、MODE_GUESS）。
 */
const EDITOR_CHROME = 168;
const HEAD_GUESS = 63;
const MODE_GUESS = 68;
/** 窄屏、手机选模型器最矮多高：搜索框、家名、思考强度之外还露得出三四个模型。 */
const COMPACT_PICKER_MIN = 300;
/** 宿主 Modal.Content 默认的行间距，窄屏滚动区里照用。 */
const GAP = 16;

/** 一格有问题时的字色（字、删除线、行下那句、淡底细边的标签）：不可用警告色，有误危险色。 */
export function toneOf(problem: RowProblem | null, styles: Styles): string {
  return problem?.severity === "unavailable" ? styles.p.warningText : styles.p.dangerText;
}

export function Editor({
  editing,
  setEditing,
  project,
  projectName,
  offered,
  cached,
  cell,
  view,
  defaultCell,
  settings,
  styles,
  danger,
  scrollable,
  compact,
}: {
  /** 窄屏、手机：选模型器排成手风琴，不分栏。 */
  compact: boolean;
  /** 桌面交给宿主滚、选模型器定高；手机、窄屏抽屉固定高，选模型器撑满、按钮钉底（跟起会话的确认框一样，confirm.ts bodyScrollable）。 */
  scrollable: boolean;
  editing: Editing | null;
  setEditing(next: Editing | null): void;
  project: string | null;
  projectName: string | null;
  offered: Offered[];
  cached: Cached;
  /** 正在改的那一格（这张表的）。 */
  cell: Cell | undefined;
  /** 正在改的那一行怎么画的（跟表上那行同一份，有问题照它写）。 */
  view: RowView | undefined;
  defaultCell: Cell | undefined;
  settings: ModeHandle;
  styles: Styles;
  danger: string;
}) {
  const i18n = useI18n();
  const toast = useToast();
  const save = useModelSet();
  const windowHeight = useWindowDimensions().height;
  const values: ModeSettings = settings.status === "ready" ? settings.values : NO_MODES;
  const value = editing?.value;
  const group = offered.find((o) => o.provider === value?.provider);
  const complete = value ? completeValue(offered, value) : null;
  const newModel = editing ? modelChanged(editing, complete) : false;
  // 存完以后这一格的链：写了模型就只认本格
  const chain = editing ? (newModel ? [editing.row] : rowChain(editing.row, cell)) : [];
  const choice = editing && group && settings.status === "ready" ? modeChoice(values, group, project, editing.row, chain) : null;
  // 存的模式没了：打开就能存，存了清掉
  const newMode = editing !== null && choice !== null && (editing.mode !== editing.openedMode || (choice.lost !== null && editing.mode === null));
  const changed = newModel || newMode;
  // 这一格自己的问题写在最上面；跟着本机默认的，问题写在「本机默认」那一行
  const issue = view?.problem ?? null;
  const note = issue ? problemNote(i18n, issue, offered, cached) : null;
  const tone = toneOf(issue, styles);
  const shown = valueLabel(i18n, view?.shown, offered, cached);
  const ownNote = issue && note && !issue.fromDefault ? note : null;
  const problem = ownNote && (view?.shown ? i18n.t("models.editor.current", { value: shown, problem: ownNote }) : sentence(ownNote));
  const fromDefault = issue?.fromDefault && note ? i18n.t("models.editor.defaultProblem", { value: shown, problem: note }) : null;
  const where = editing ? `${projectName ? `${projectName} · ` : ""}${rowName(i18n, editing.row)}` : "";
  // 本机默认表里跟上级的四格，自己写了才能恢复跟随
  const parent = editing && project === null && editing.here ? PARENT_ROW[editing.row] : undefined;
  // 量出来的：滚动区可视高（窄屏）、选模型器上面那几行、权限行
  const [fit, setFit] = useState({ viewport: 0, head: 0, mode: 0 });
  const measure = (key: keyof typeof fit) => (event: LayoutChangeEvent) => {
    const h = Math.round(event.nativeEvent.layout.height);
    setFit((f) => (f[key] === h ? f : { ...f, [key]: h }));
  };

  const followText = (c: ModeChoice) => i18n.t("models.editor.mode.follow", { mode: c.follow.mode?.label ?? i18n.t("models.editor.mode.none") });
  /** 选着「跟随」时提示跟的是哪一格。 */
  const followFrom = (c: ModeChoice) => {
    if (c.follow.from === "cell") return i18n.t("models.editor.mode.fromDefault");
    if (c.follow.from === "parent" && c.source) return i18n.t("models.editor.mode.fromRow", { row: rowName(i18n, c.source) });
    return i18n.t("models.editor.mode.fromProvider");
  };
  const chosenMode = choice && editing?.mode ? group?.modes.find((m) => m.id === editing.mode) : undefined;
  const following = editing?.mode === null;
  const stops = (chosenMode ?? (following ? choice?.follow.mode : undefined))?.unattended === false ? i18n.t("models.modes.stops") : null;
  const modeHint = [choice && following ? followFrom(choice) : null, stops].filter(Boolean).join(i18n.t("models.editor.mode.hintJoin")) || undefined;

  const failed = (caught: unknown) =>
    toast.error(i18n.t("models.editor.notSaved", { error: caught instanceof Error ? caught.message : String(caught) }));

  /** 写模型表这一格：没成报错、返回 false。 */
  const writeModel = async (row: string, next: RowValue | null, table: string | null) => {
    try {
      const out = await save.mutateAsync({ project: table, row, value: next });
      if (out.ok) return true;
      toast.error(i18n.t("models.editor.notSaved", { error: problemText(i18n, out.error) ?? i18n.t("models.editor.unknownReason") }));
    } catch (caught) {
      failed(caught);
    }
    return false;
  };
  /** 存设置里的权限；没变不存。没成报错（模型那边已经存了的不回滚）、返回 false。 */
  const writeModes = async (next: ModeSettings) => {
    if (next === values) return true;
    const ok = settings.status === "ready" && (await settings.save(next, settings.revision));
    if (!ok) {
      toast.error(i18n.t("models.editor.modeNotSaved"));
      void settings.reload();
    }
    return ok;
  };

  const store = async () => {
    if (!editing || !changed) return;
    const { row } = editing;
    setEditing(null);
    if (newModel && complete && !(await writeModel(row, complete, project))) return;
    // 换了家时权限已经回到「跟随」，这里照弹框里选的写或清；新那一家没有模式清单的，改了模型也清掉旧覆写（换回旧家不复活）
    const nextModes =
      settings.status !== "ready" ? values : choice ? savedMode(values, group, project, row, editing.mode) : newModel ? withCellMode(values, project, row, null) : values;
    if (!(await writeModes(nextModes))) return;
    if (newModel && complete)
      toast.show(i18n.t("models.editor.saved", { where, value: valueLabel(i18n, complete, offered, cached) }), { variant: "success" });
    else if (choice)
      toast.show(i18n.t("models.editor.modeSaved", { where, mode: chosenMode?.label ?? followText(choice) }), { variant: "success" });
  };
  /** 撤回（项目表）、恢复跟随（本机默认表）：模型表这一格写 null，再清掉这张表这一格的权限覆写。 */
  const clear = async (message: string) => {
    if (!editing) return;
    const { row } = editing;
    setEditing(null);
    if (!(await writeModel(row, null, project))) return;
    if (!(await writeModes(withCellMode(values, project, row, null)))) return;
    toast.show(message, { variant: "success" });
  };

  const head = (
    <>
      {problem ? <Text style={{ color: tone, fontSize: 13, lineHeight: 19 }}>{problem}</Text> : null}
      {project ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Text style={fromDefault ? { flex: 1, color: tone, fontSize: 13, lineHeight: 19 } : [styles.muted, { flex: 1 }]}>
            {fromDefault ??
              i18n.t("models.editor.localDefault", { value: valueLabel(i18n, defaultCell?.here ?? defaultCell?.used ?? null, offered, cached) })}
          </Text>
          {editing?.here ? (
            <Pressable accessibilityRole="button" style={styles.ghost} onPress={() => void clear(i18n.t("models.editor.reverted", { where }))}>
              <Text style={styles.ghostText}>{i18n.t("models.editor.revert")}</Text>
            </Pressable>
          ) : (
            <Tag text={i18n.t("models.editor.followsDefault")} color={styles.muted.color} />
          )}
        </View>
      ) : null}
      {parent ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Text style={[styles.muted, { flex: 1 }]}>{i18n.t(`models.editor.custom.${parent}`)}</Text>
          <Pressable accessibilityRole="button" style={styles.ghost} onPress={() => void clear(i18n.t(`models.editor.restored.${parent}`, { where }))}>
            <Text style={styles.ghostText}>{i18n.t(`models.editor.restore.${parent}`)}</Text>
          </Pressable>
        </View>
      ) : null}
    </>
  );
  const hasHead = Boolean(problem || project || parent);
  // 桌面：说明折行、权限提示两句时上面几行和权限行会高，照量出来的扣，按钮行不被挤出弹框
  const height = pickerHeight(
    windowHeight,
    EDITOR_CHROME + (hasHead ? (fit.head || HEAD_GUESS) + GAP : 0) + (choice ? (fit.mode || MODE_GUESS) + GAP : 0),
  );
  const modeRow =
    editing && choice && group ? (
      <SettingsSelect
        label={i18n.t("models.editor.mode.label")}
        value={editing.mode ?? ""}
        options={[{ label: followText(choice), value: "" }, ...group.modes.map((m) => ({ label: m.label, value: m.id }))]}
        error={choice.lost && editing.mode === null ? i18n.t("models.editor.mode.lost", { mode: choice.lost }) : null}
        hint={modeHint}
        onValueChange={(id) => setEditing({ ...editing, mode: id || null })}
      />
    ) : null;
  const picker = editing ? (
    <ModelPicker
      offered={offered}
      value={editing.value}
      styles={styles}
      height={scrollable ? height : fitPickerHeight(fit.viewport, [hasHead ? fit.head : 0, modeRow ? fit.mode : 0], GAP, COMPACT_PICKER_MIN)}
      compact={compact}
      onModel={(provider, id) => {
        const next = chooseIn(offered, editing.value, provider, id);
        // 换了家，权限回到「跟随」（那一家的模式清单不一样）
        setEditing({ ...editing, value: next, mode: next.provider === editing.value.provider ? editing.mode : null });
      }}
      onEffort={(effort) => setEditing({ ...editing, value: { ...editing.value, effort } })}
    />
  ) : null;

  return (
    <Modal title={where} open={editing !== null} onOpenChange={(open) => (open ? null : setEditing(null))}>
      <Modal.Content scrollable={scrollable}>
        {scrollable ? (
          <>
            {hasHead ? (
              <View style={{ gap: GAP }} onLayout={measure("head")}>
                {head}
              </View>
            ) : null}
            {picker}
            {modeRow ? <View onLayout={measure("mode")}>{modeRow}</View> : null}
          </>
        ) : (
          <ScrollView
            style={{ flex: 1 }}
            contentContainerStyle={{ gap: GAP }}
            onLayout={measure("viewport")}
            keyboardShouldPersistTaps="handled"
            nestedScrollEnabled
          >
            {hasHead ? (
              <View style={{ gap: GAP }} onLayout={measure("head")}>
                {head}
              </View>
            ) : null}
            {picker}
            {modeRow ? <View onLayout={measure("mode")}>{modeRow}</View> : null}
          </ScrollView>
        )}
        <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
          <Pressable accessibilityRole="button" style={styles.ghost} onPress={() => setEditing(null)}>
            <Text style={styles.ghostText}>{i18n.t("models.editor.cancel")}</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            style={[styles.button, styles.buttonPrimary, !changed ? { opacity: 0.4 } : null]}
            disabled={!changed}
            onPress={() => void store()}
          >
            <Text style={[styles.buttonText, styles.buttonPrimaryText]}>{i18n.t("models.editor.save")}</Text>
          </Pressable>
        </View>
      </Modal.Content>
    </Modal>
  );
}
