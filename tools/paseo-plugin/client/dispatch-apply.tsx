// 起会话确认框里模型、权限卡片下面的「同时应用当前模型与权限到对应配置」：改过模型或权限、这次派活有对应的格才画，默认不勾；
// 勾上展开「本机默认 / 仅当前项目」二选一（默认本机默认），选本机默认而这个项目还是用自己的，下面温和提一句。
// 点派出时先写模型表那一格、再存权限设置，哪一步没成都报错、留在框里（写什么见 client/apply.ts）。
import { Icon, useToast } from "@getpaseo/plugin/client/ui";
import { Pressable, Text, View } from "react-native";
import type { Models } from "../shared/board";
import type { ModeSettings } from "../shared/modes";
import { applyKeepsProject, type ApplyPlan } from "./apply";
import { applies, type ApplyScope, chooseApply, type Confirm, modeOf, toggleApply } from "./confirm";
import { useModelSet } from "./data";
import { useI18n } from "./i18n";
import type { ModeHandle } from "./models-view";
import { problemText } from "./problem";
import type { Styles } from "./style";

const SCOPES: readonly ApplyScope[] = ["default", "project"];

export function ApplyBox({
  c,
  table,
  settings,
  styles,
  update,
}: {
  c: Confirm;
  table: Models;
  settings: ModeSettings;
  styles: Styles;
  update(next: (c: Confirm) => Confirm): void;
}) {
  const i18n = useI18n();
  if (!applies(c, modeOf(c, table.offered, settings))) return null;
  const on = c.apply !== null;
  return (
    <View style={{ gap: 8 }}>
      <Pressable
        accessibilityRole="checkbox"
        accessibilityState={{ checked: on }}
        style={[styles.row, { gap: 8 }]}
        onPress={() => update(toggleApply)}
      >
        <View style={[styles.check, on ? styles.checkOn : null]}>{on ? <Icon name="Check" size={10} color={styles.p.accentForeground} /> : null}</View>
        <Text style={[styles.name, { flex: 1, fontSize: 13 }]}>{i18n.t("dispatch.apply.label")}</Text>
      </Pressable>
      {on ? (
        <View accessibilityRole="radiogroup" style={[styles.row, { flexWrap: "wrap", gap: 16, paddingLeft: 24 }]}>
          {SCOPES.map((scope) => {
            const picked = c.apply === scope;
            return (
              <Pressable
                key={scope}
                accessibilityRole="radio"
                accessibilityState={{ checked: picked }}
                style={[styles.row, { gap: 6 }]}
                onPress={() => update((x) => chooseApply(x, scope))}
              >
                <View style={[styles.radio, picked ? { borderColor: styles.p.accent } : null]}>
                  {picked ? <View style={[styles.dot, { backgroundColor: styles.p.accent }]} /> : null}
                </View>
                <Text style={[styles.name, { fontSize: 13 }, picked ? { color: styles.p.accentText } : null]}>{i18n.t(`dispatch.apply.${scope}`)}</Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}
      {applyKeepsProject(c, table, settings) ? (
        <Text style={[styles.small, { paddingLeft: 24 }]}>{i18n.t("dispatch.apply.keepsProject")}</Text>
      ) : null}
    </View>
  );
}

/**
 * 写配置：先 models.set 写这一格（换了模型才写），没成报错、返回 false；再存权限设置，没成（读不了、修订号对不上）也报错并重读，
 * 这时模型已经存了、不回滚，再点一次是安全的（pg 对一样的值不写也不记）。都成了返回 true，缓存由 useModelSet 和宿主失效。
 */
export function useApplyToConfig(settings: ModeHandle) {
  const i18n = useI18n();
  const toast = useToast();
  const setModel = useModelSet();
  return async (plan: ApplyPlan) => {
    const unknown = i18n.t("dispatch.unknownReason");
    if (plan.model) {
      const said = await setModel.mutateAsync({ project: plan.project, row: plan.row, value: plan.model }).then(
        (out) => (out.ok ? null : (problemText(i18n, out.error) ?? unknown)),
        (caught: unknown) => (caught instanceof Error ? caught.message : String(caught)),
      );
      if (said !== null) {
        toast.error(i18n.t("dispatch.apply.modelNotSaved", { error: said }));
        return false;
      }
    }
    if (!plan.modes) return true;
    const ok = settings.status === "ready" && (await settings.save(plan.modes, settings.revision));
    if (ok) return true;
    toast.error(i18n.t(plan.model ? "dispatch.apply.modesNotSavedModelSaved" : "dispatch.apply.modesNotSaved"));
    void settings.reload();
    return false;
  };
}
