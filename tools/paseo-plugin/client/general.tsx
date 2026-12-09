// 设置 → 插件 → Project Garden →「通用」，两组：
// - 本机默认：语言（跟随 Paseo、English、简体中文，存在这台设备上，i18n/lang.ts 的 LANGUAGE，改了界面马上换）；
//   时区（跟随系统、常用时区或自定义 IANA 名，调 pg timezone set，本机所有项目的统计日切和看板日期时刻都按它）；
//   并行步骤上限（pg limit，点了弹框改，client/limit.tsx）；「自动接入 Paseo 新增的 Git 项目」（默认关，存在 pg 的本机项目列表里）；
// - 按项目设置：各项目的并行步骤上限，单独设过的在前，多了折叠；
// - 工具链与卸载、Git 钩子、卸载前清理（client/toolchain-settings.tsx）。
// 看板上满槽的「调整上限」用 openLimitSettings 打开这一页，挂上时等数据到了直接弹那个项目的编辑框。
import { type PluginSurfaceProps, useSettings } from "@getpaseo/plugin/client";
import {
  SettingsAction,
  SettingsCard,
  SettingsInput,
  SettingsSection,
  SettingsSelect,
  SettingsSwitch,
  useToast,
} from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { View } from "react-native";
import { ProjectCommitMsgSettings } from "./commit-msg-settings";
import { useAutoAdopt, useLimitShow, useTimezoneSet, useTimezoneShow } from "./data";
import {
  CUSTOM_ZONE,
  languageOptions,
  SYSTEM_ZONE,
  timezoneChoice,
  timezoneNameOk,
  timezoneOptions,
} from "./general-options";
import { LANGUAGE, type LangPref, useI18n, useLangPref } from "./i18n";
import { LimitEditor, type LimitEditing, LocalLimitRow, ProjectLimits } from "./limit";
import { openSettingsTab } from "./models";
import { problemText } from "./problem";
import { makeStyles } from "./style";
import { ToolchainSettings } from "./toolchain-settings";

export const GENERAL_SETTINGS = "general";

// 满槽入口打开这一页时先记下项目，这一页挂上时取走（跟模型表、计划同步一个办法）
let pendingLimit: string | null = null;

/** 打开「通用」页并弹出这个项目的并行步骤上限编辑框。这个版本的 Paseo 打不开设置时返回 false。 */
export function openLimitSettings(project: string): boolean {
  pendingLimit = project;
  if (openSettingsTab(GENERAL_SETTINGS)) return true;
  pendingLimit = null;
  return false;
}

export function GeneralSettings({ theme, layout }: PluginSurfaceProps) {
  const i18n = useI18n();
  const styles = useMemo(() => makeStyles(theme, layout.compact), [theme, layout.compact]);
  const limit = useLimitShow();
  const status = limit.data?.data ?? null;
  const limitError = limit.data?.error
    ? `${i18n.t("general.limit.readFailed")}${i18n.t("common.punct.colon")}${problemText(i18n, limit.data.error)}`
    : limit.error
      ? `${i18n.t("general.limit.readFailed")}${i18n.t("common.punct.colon")}${limit.error.message}`
      : null;
  const [focus] = useState(() => {
    const wanted = pendingLimit;
    pendingLimit = null;
    return wanted;
  });
  const [editing, setEditing] = useState(null as LimitEditing | null);
  // 跳来的项目：数据到了弹一次它的编辑框（读不了的不弹）
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current || focus === null || !status) return;
    opened.current = true;
    if (status.projects.some((p) => p.id === focus && p.effective !== null)) setEditing({ project: focus });
  }, [focus, status]);
  return (
    <View>
      <SettingsSection title={i18n.t("general.local")}>
        <SettingsCard>
          <LanguageRow />
          <TimezoneRows />
          <LocalLimitRow status={status} styles={styles} onPress={() => setEditing({ project: null })} />
          <AutoAdoptRow />
        </SettingsCard>
      </SettingsSection>
      <ProjectLimits
        status={status}
        pending={limit.isPending}
        error={limitError}
        focus={focus}
        styles={styles}
        onEdit={(project) => setEditing({ project })}
      />
      <LimitEditor editing={editing} status={status} styles={styles} onClose={() => setEditing(null)} />
      <ProjectCommitMsgSettings />
      <ToolchainSettings styles={styles} compact={layout.compact} />
    </View>
  );
}

/** 自动接入 Paseo 之后新加的 Git 项目：只对开着时新出现、没忽略的生效（client/arrivals.ts 认新，服务端再核一遍）。 */
function AutoAdoptRow() {
  const i18n = useI18n();
  const toast = useToast();
  const { read, write } = useAutoAdopt();
  const failed = write.data?.error ?? read.data?.error;
  return (
    <SettingsSwitch
      label={i18n.t("adopt.auto.label")}
      hint={i18n.t("adopt.auto.hint")}
      value={write.isPending && write.variables !== undefined ? write.variables : (read.data?.enabled ?? false)}
      disabled={read.isPending || write.isPending}
      error={failed ? problemText(i18n, failed) : read.error ? read.error.message : null}
      onValueChange={(next) =>
        write.mutate(next, {
          onError: (caught) => toast.error(i18n.t("adopt.auto.failed", { reason: caught.message })),
        })
      }
    />
  );
}

function LanguageRow() {
  const i18n = useI18n();
  const settings = useSettings(LANGUAGE);
  const pref = useLangPref();
  // 存的时候先按选的画，存完（成没成）回到设置里读到的
  const [chosen, setChosen] = useState(null as LangPref | null);
  const [failed, setFailed] = useState(false);
  const writable = settings.status === "ready" || settings.status === "invalid";
  const choose = (next: LangPref) => {
    if (!writable || next === pref) return;
    setChosen(next);
    setFailed(false);
    void settings.save({ language: next }, settings.revision).then((ok) => {
      setChosen(null);
      setFailed(!ok);
    });
  };
  const why = i18n.t("general.language.saveFailed");
  const error = failed
    ? settings.saveError
      ? `${why}${i18n.t("common.punct.colon")}${settings.saveError}`
      : why
    : settings.status === "error"
      ? settings.error
      : null;
  return (
    <SettingsSelect
      label={i18n.t("general.language.label")}
      hint={i18n.t("general.language.hint")}
      value={chosen ?? pref}
      options={languageOptions(i18n)}
      disabled={!writable || chosen !== null}
      error={error}
      onValueChange={choose}
    />
  );
}

function TimezoneRows() {
  const i18n = useI18n();
  const toast = useToast();
  const show = useTimezoneShow();
  const set = useTimezoneSet();
  const data = show.data;
  const configured = data?.configured ?? null;
  const choice = timezoneChoice(configured);
  // 选了自定义、还没存上时在填的名字；null 是没在填（设置里本来就是自定义时输入框里是那个名字）
  const [draft, setDraft] = useState(null as string | null);
  const [error, setError] = useState(null as string | null);
  const shown = draft !== null ? CUSTOM_ZONE : choice;
  const text = draft ?? (choice === CUSTOM_ZONE ? (configured ?? "") : "");
  const name = text.trim();
  const busy = show.isPending || set.isPending;

  const save = (zone: string) => {
    setError(null);
    set.mutate(zone, {
      onSuccess: (result) => {
        if (!result.ok) {
          setError(problemText(i18n, result.error) ?? i18n.t("problem.timezone-set-failed"));
          return;
        }
        setDraft(null);
        toast.show(
          zone === SYSTEM_ZONE ? i18n.t("general.timezone.savedSystem") : i18n.t("general.timezone.saved", { zone }),
          { variant: "success" },
        );
      },
      onError: (caught) => setError(caught.message),
    });
  };

  const choose = (value: string) => {
    setError(null);
    if (value === CUSTOM_ZONE) {
      setDraft(choice === CUSTOM_ZONE ? (configured ?? "") : "");
      return;
    }
    setDraft(null);
    if (value !== choice) save(value);
  };

  const loadError = problemText(i18n, data?.error) ?? (show.error ? show.error.message : null);
  const invalid = name !== "" && !timezoneNameOk(name);
  const warning = error ?? loadError;
  // 生效的时区接在说明后面（卡里一行一项，不另起灰字）
  const effective = data?.effective
    ? i18n.t(choice === SYSTEM_ZONE ? "general.timezone.effectiveSystem" : "general.timezone.effective", { zone: data.effective })
    : null;
  return (
    <>
      <SettingsSelect
        label={i18n.t("general.timezone.label")}
        hint={effective ? i18n.t("general.timezone.hintEffective", { hint: i18n.t("general.timezone.hint"), effective }) : i18n.t("general.timezone.hint")}
        value={shown}
        options={timezoneOptions(i18n)}
        disabled={busy}
        error={warning}
        onValueChange={choose}
      />
      {shown === CUSTOM_ZONE ? (
        <View key={configured ?? ""}>
          <SettingsInput
            label={i18n.t("general.timezone.customLabel")}
            initialValue={text}
            placeholder={i18n.t("general.timezone.customPlaceholder")}
            error={invalid ? i18n.t("general.timezone.customInvalid") : null}
            onChangeText={(next) => setDraft(next)}
          />
          <SettingsAction
            label={i18n.t("general.timezone.use")}
            actionLabel={i18n.t("general.timezone.save")}
            disabled={busy || !name || invalid || name === configured}
            onPress={() => save(name)}
          />
        </View>
      ) : null}
    </>
  );
}
