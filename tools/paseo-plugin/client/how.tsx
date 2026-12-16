// 设置 → 插件 → Project Garden →「怎么运转」：一件事从你提出来到部署、发布走的六站（部署、发布两站可选），每站谁来做、哪里会停下来等你；
// 提出那站下面是「AI 拟定」小标记的图例；下面是一步最多走的六格怎么对上这六站，做一步的三个按钮（开工、接手、重派）各在什么时候出，再是「待你处理」各类各点哪个按钮；六站图下面一句说侧栏「项目」行尾的进行中指示。
// 用词照 GLOSSARY.md，图不能点。
import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import { Icon, SettingsAction, SettingsCard, SettingsSection } from "@getpaseo/plugin/client/ui";
import { useMemo } from "react";
import { Text, View } from "react-native";
import { MODELS_SETTINGS, openSettingsTab } from "./models";
import { makeStyles, type Styles } from "./style";
import { type I18n, type Key, useI18n } from "./i18n";
import { list, quote } from "./i18n/format";
import { Tag } from "./tag";
import { stepState } from "./words";

/** 谁来做：你（警告色），会话（主题主色）。 */
type Who = { you: boolean; text: string };

type StationId = "propose" | "split" | "start" | "merge" | "deploy" | "release";
/** 待你处理的类型（action.id、waiting.code）。 */
type Wait = "clarify" | "reply" | "inbox-respond" | "inbox-done" | "reassign" | "stopped-unmerged" | "deploy" | "configure";

interface Station {
  id: StationId;
  icon: string;
  /** 这一站会停下来等你的几种「待你处理」。 */
  waits: Wait[];
  /** 可选的站（部署、发布）：项目没开就没有这一站，站名旁带「可选」。 */
  optional?: boolean;
}

const STATIONS: Station[] = [
  { id: "propose", icon: "MessageSquare", waits: [] },
  { id: "split", icon: "ListTree", waits: ["clarify"] },
  { id: "start", icon: "Hammer", waits: ["reply", "inbox-respond", "inbox-done", "reassign", "stopped-unmerged"] },
  { id: "merge", icon: "GitMerge", waits: [] },
  { id: "deploy", icon: "Rocket", waits: ["deploy", "configure", "reply"], optional: true },
  { id: "release", icon: "Package", waits: [], optional: true },
];

/** 一站的名字。 */
function stationName(i18n: I18n, id: StationId): string {
  return i18n.t(`how.station.${id}.name` as Key, {} as never);
}

/** 一站谁来做：提出是你和当场的会话，部署是你点「部署」和部署会话，发布是你照发布方式发版，别的只有会话。 */
function stationWho(i18n: I18n, id: StationId): Who[] {
  if (id === "release") return [{ you: true, text: i18n.t("how.station.release.you") }];
  const session = { you: false, text: i18n.t(`how.station.${id}.session` as Key, {} as never) };
  if (id === "propose") return [{ you: true, text: i18n.t("how.station.propose.you") }, session];
  if (id === "deploy") {
    const button = quote(i18n, i18n.t("common.action.deploy"));
    return [{ you: true, text: i18n.t("how.station.deploy.you", { button }) }, session];
  }
  return [session];
}

/** 步骤最多走的六格各落在哪一站（拆步骤那站占前两格）；格名照 words.ts stepState 的键，最后一格是「已发布」。 */
const SPANS: { station: StationId; cells: string[] }[] = [
  { station: "split", cells: ["needs-details", "ready"] },
  { station: "start", cells: ["in-progress"] },
  { station: "merge", cells: ["merged"] },
  { station: "deploy", cells: ["deployed"] },
  { station: "release", cells: ["released"] },
];
/** 走完的那格（成功色）。 */
const END_CELL = "released";

/** 一行：左边行上写的字和颜色（照看板：待开工主题主色、已暂停灰、等你处理警告色），中间按钮，右边点了做什么。 */
interface ButtonRow {
  key: string;
  line: string;
  tone: "blue" | "gray" | "orange";
  button?: string;
  what: string;
}

/** 做一步的三个按钮：步骤行上写的状态、按钮、点了做什么（照 GLOSSARY.md「待开工」「接手」「等你重派」）。 */
function stepButtons(i18n: I18n): ButtonRow[] {
  return [
    {
      key: "start",
      line: i18n.t("common.status.ready"),
      tone: "blue",
      button: i18n.t("common.action.start"),
      what: i18n.t("how.step.start"),
    },
    {
      key: "resume",
      line: i18n.t("common.mark.paused"),
      tone: "gray",
      button: i18n.t("common.action.resume"),
      what: i18n.t("how.step.resume"),
    },
    {
      key: "reassign",
      line: i18n.t("common.waiting.reassign"),
      tone: "orange",
      button: i18n.t("common.action.reassign"),
      what: i18n.t("how.step.reassign"),
    },
  ];
}

/** 说明里画成主操作按钮的几行（看板上开工、接手、部署填主题主色），其余画成待你处理的淡底按钮。 */
const PRIMARY = new Set(["start", "resume", "deploy"]);

const WAITS: Wait[] = ["clarify", "reply", "inbox-respond", "inbox-done", "reassign", "stopped-unmerged", "deploy", "configure"];

/** 「待你处理」各类：行上的字、按钮、点了做什么（照需求「看板布局和排版」那张表）。 */
function waitButtons(i18n: I18n): ButtonRow[] {
  return WAITS.map((code) => ({
    key: code,
    line: i18n.t(`common.waiting.${code}`),
    tone: "orange",
    button: i18n.t(`common.action.${code}`),
    what: i18n.t(`how.waiting.${code}`),
  }));
}

function WhoChip({ who, styles }: { who: Who; styles: Styles }) {
  const color = who.you ? styles.p.warningText : styles.p.accentText;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
      <Icon name={who.you ? "User" : "Bot"} size={13} color={color} />
      <Text style={{ color, fontSize: 13, fontWeight: "600" }}>{who.text}</Text>
    </View>
  );
}

function WaitTag({ text, styles }: { text: string; styles: Styles }) {
  return (
    <View style={{ paddingHorizontal: 6, paddingVertical: 1, borderRadius: 4, borderWidth: 1, borderColor: styles.p.warningBorder, backgroundColor: styles.p.warningTint }}>
      <Text style={{ color: styles.p.warningText, fontSize: 12 }}>{text}</Text>
    </View>
  );
}

/** 提出那站下面的图例：「AI 拟定」小标记（样子照 client/ai-drafted.tsx，这里不能点）和一句什么意思、什么时候去掉。 */
function AiDraftedLegend({ styles }: { styles: Styles }) {
  const i18n = useI18n();
  return (
    <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 8, marginTop: 2 }}>
      <View style={{ paddingTop: 1 }}>
        <Tag text={i18n.t("common.aiDrafted.label")} color={styles.muted.color} />
      </View>
      <Text style={[styles.muted, { flex: 1 }]}>
        {i18n.t("how.aiDrafted", {
          promoting: quote(i18n, i18n.t("common.busy.promote")),
          clarifying: quote(i18n, i18n.t("common.busy.clarify")),
        })}
      </Text>
    </View>
  );
}

function Flow({ styles }: { styles: Styles }) {
  const i18n = useI18n();
  const line = styles.rule.backgroundColor;
  return (
    <View style={{ paddingVertical: 6 }}>
      {STATIONS.map((s, i) => {
        const last = i === STATIONS.length - 1;
        const what = s.id === "split"
          ? i18n.t("how.station.split.what", {
              stage: quote(i18n, i18n.t("project.stage.promote")),
              status: quote(i18n, i18n.t("common.status.needs-details")),
              button: quote(i18n, i18n.t("common.action.detail")),
              detailing: quote(i18n, i18n.t("common.status.detailing")),
              develop: quote(i18n, i18n.t("project.stage.develop")),
            })
          : i18n.t(`how.station.${s.id}.what`);
        return (
          <View key={s.id} style={{ flexDirection: "row", gap: 12, paddingHorizontal: 16 }}>
            {/* 左边一根竖线串起六站 */}
            <View style={{ alignItems: "center", width: 28 }}>
              <View style={{ width: 2, height: 10, backgroundColor: i === 0 ? "transparent" : line }} />
              <View
                style={{
                  width: 28,
                  height: 28,
                  borderRadius: 14,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: styles.chip.backgroundColor,
                }}
              >
                <Icon name={s.icon} size={15} color={styles.text.color} />
              </View>
              <View style={{ width: 2, flex: 1, backgroundColor: last ? "transparent" : line }} />
            </View>
            <View style={{ flex: 1, gap: 4, paddingTop: 10, paddingBottom: last ? 10 : 16 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 10, flexWrap: "wrap", minHeight: 28 }}>
                <Text style={[styles.nameStrong, { fontSize: 15 }]}>
                  {i + 1} {stationName(i18n, s.id)}
                </Text>
                {stationWho(i18n, s.id).map((w) => (
                  <WhoChip key={w.text} who={w} styles={styles} />
                ))}
                {s.optional ? <Tag text={i18n.t("how.optional")} color={styles.muted.color} /> : null}
              </View>
              <Text style={styles.muted}>{what}</Text>
              {s.id === "propose" ? <AiDraftedLegend styles={styles} /> : null}
              {s.waits.length ? (
                <View style={{ flexDirection: "row", gap: 6, flexWrap: "wrap", marginTop: 2 }}>
                  {s.waits.map((w) => (
                    <WaitTag key={w} text={i18n.t(`common.waiting.${w}`)} styles={styles} />
                  ))}
                </View>
              ) : null}
            </View>
          </View>
        );
      })}
    </View>
  );
}

/** 六格排一行，下面一条括号标它属于哪一站；底下一句说没开部署、发布的步少哪几格、最后一格叫什么。 */
function Track({ styles }: { styles: Styles }) {
  const i18n = useI18n();
  return (
    <View style={{ padding: 16, gap: 6 }}>
      <View style={{ flexDirection: "row", gap: 3 }}>
        {SPANS.map((span) => (
          <View key={span.station} style={{ flex: span.cells.length, gap: 6 }}>
            {/* 格子那排撑满：某格折成两行时各段一样高，底下的括号线对齐 */}
            <View style={{ flexDirection: "row", gap: 3, flexGrow: 1 }}>
              {span.cells.map((cell) => (
                <View
                  key={cell}
                  style={{
                    flex: 1,
                    alignItems: "center",
                    justifyContent: "center",
                    paddingVertical: 5,
                    borderRadius: 5,
                    borderWidth: 1,
                    borderColor: cell === END_CELL ? styles.p.successBorder : styles.rule.backgroundColor,
                    backgroundColor: cell === END_CELL ? styles.p.successTint : "transparent",
                  }}
                >
                  <Text
                    numberOfLines={2}
                    style={{ fontSize: 11, textAlign: "center", color: cell === END_CELL ? styles.p.successText : styles.text.color }}
                  >
                    {stepState(i18n, cell)}
                  </Text>
                </View>
              ))}
            </View>
            <View
              style={{
                height: 6,
                borderBottomWidth: 1.5,
                borderLeftWidth: 1.5,
                borderRightWidth: 1.5,
                borderColor: styles.muted.color,
                borderBottomLeftRadius: 3,
                borderBottomRightRadius: 3,
                marginHorizontal: 2,
              }}
            />
            <Text style={[styles.small, { textAlign: "center" }]}>{stationName(i18n, span.station)}</Text>
          </View>
        ))}
      </View>
      <Text style={[styles.muted, { marginTop: 4 }]}>
        {i18n.t("how.trackNote", {
          deployed: quote(i18n, stepState(i18n, "deployed")),
          merged: quote(i18n, stepState(i18n, "merged")),
          live: quote(i18n, stepState(i18n, "live")),
          done: quote(i18n, stepState(i18n, "done")),
        })}
      </Text>
    </View>
  );
}

/** 一行一个按钮：左边行上写的字（颜色照看板：待开工主题主色、已暂停灰、等你处理警告色），中间按钮（开工、接手、部署是主操作，其余是待你处理），右边点了做什么。 */
function ButtonRows({ rows, styles }: { rows: ButtonRow[]; styles: Styles }) {
  const i18n = useI18n();
  const color = { blue: styles.p.accentText, gray: styles.muted.color, orange: styles.p.warningText };
  // 中文四个字一行；英文按词折，最长的词（reassigning）也要放得下
  const lineWidth = i18n.lang === "zh-CN" ? 64 : 100;
  return (
    <>
      {rows.map(({ key, line, tone, button, what }) => (
        <View key={key} style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 16, paddingVertical: 10 }}>
          <Text style={{ color: color[tone], fontSize: 14, fontWeight: "600", width: lineWidth }}>{line}</Text>
          {button ? (
            <View style={[styles.button, PRIMARY.has(key) ? styles.buttonPrimary : styles.buttonWarn, { paddingVertical: 1, paddingHorizontal: 8 }]}>
              <Text style={[styles.buttonText, PRIMARY.has(key) ? styles.buttonPrimaryText : styles.buttonWarnText, { fontSize: 12 }]}>{button}</Text>
            </View>
          ) : null}
          <Text style={[styles.muted, { flex: 1 }]}>{what}</Text>
        </View>
      ))}
    </>
  );
}

export function HowSettings({ theme, layout }: PluginSurfaceProps) {
  const i18n = useI18n();
  const styles = useMemo(() => makeStyles(theme, layout.compact), [theme, layout.compact]);
  return (
    <View style={{ gap: 20 }}>
      <SettingsSection title={i18n.t("how.section.flow")}>
        <SettingsCard>
          <Flow styles={styles} />
        </SettingsCard>
        <Text style={[styles.muted, { marginTop: 8 }]}>{i18n.t("how.sidebar")}</Text>
      </SettingsSection>
      <SettingsSection title={i18n.t("how.section.track")}>
        <SettingsCard>
          <Track styles={styles} />
        </SettingsCard>
      </SettingsSection>
      <SettingsSection
        title={list(i18n, [i18n.t("common.action.start"), i18n.t("common.action.resume"), i18n.t("common.action.reassign")])}
      >
        <SettingsCard>
          <ButtonRows rows={stepButtons(i18n)} styles={styles} />
        </SettingsCard>
        <Text style={[styles.muted, { marginTop: 8 }]}>{i18n.t("how.step.note")}</Text>
      </SettingsSection>
      <SettingsSection title={i18n.t("common.group.action-needed")}>
        <SettingsCard>
          <ButtonRows rows={waitButtons(i18n)} styles={styles} />
        </SettingsCard>
        <Text style={[styles.muted, { marginTop: 8 }]}>{i18n.t("how.waiting.note")}</Text>
        <Text style={[styles.muted, { marginTop: 4 }]}>{i18n.t("how.waiting.digest")}</Text>
        <Text style={[styles.muted, { marginTop: 4 }]}>{i18n.t("how.waiting.discuss")}</Text>
      </SettingsSection>
      <SettingsSection title={i18n.t("how.section.model")}>
        <SettingsCard>
          <SettingsAction
            label={i18n.t("how.model.label")}
            hint={i18n.t("how.model.hint")}
            actionLabel={i18n.t("how.model.action")}
            onPress={() => openSettingsTab(MODELS_SETTINGS)}
          />
        </SettingsCard>
      </SettingsSection>
    </View>
  );
}
