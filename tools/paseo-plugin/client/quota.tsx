import { SettingsAction, SettingsCard, SettingsInput, SettingsRow, SettingsSection } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Text } from "react-native";
import { quotaShowRpc, type QuotaStatus } from "../shared/quota";
import { useQuotaSetRpc } from "./data";
import { useI18n } from "./i18n";
import { list } from "./i18n/format";
import { problemText } from "./problem";
import { useRpcJob } from "./rpc";
import type { Styles } from "./style";

type Occupants = { pid: number | null; command: string | null; slots: number[]; over: number[] };
type OccupantsByPid = Map<Occupants["pid"], Occupants>;

function occupants(status: QuotaStatus): Occupants[] {
  const byPid: OccupantsByPid = new Map();
  for (const key of ["slots", "over"] as const) {
    for (const { slot, pid, command } of status[key]) {
      const person = byPid.get(pid) ?? { pid, command, slots: [], over: [] };
      person[key].push(slot);
      byPid.set(pid, person);
    }
  }
  return [...byPid.values()];
}

export function QuotaSettings({ styles }: { styles: Styles }) {
  const i18n = useI18n();
  const get = useRpcJob(quotaShowRpc);
  const set = useQuotaSetRpc();
  const shown = useQuery({
    queryKey: ["projectgarden", "quota"],
    queryFn: () => get({}),
    refetchInterval: 5_000,
  });
  const write = useMutation({
    mutationFn: (quota: number | "default") => set({ quota }),
    onSuccess: async (result) => {
      if (result.ok) await shown.refetch();
    },
  });
  const status = shown.data?.data;
  const error = problemText(i18n, shown.data?.error) ?? shown.error?.message;
  const writeError = problemText(i18n, write.data?.error) ?? write.error?.message;
  return (
    <SettingsSection title={i18n.t("quota.title")}>
      {error ? <Text selectable style={styles.warn}>{error}</Text> : null}
      {shown.isPending ? <Text style={styles.muted}>{i18n.t("quota.reading")}</Text> : null}
      {status ? (
        <>
          <QuotaEditor
            key={String(status.configured)}
            status={status}
            busy={write.isPending}
            onSave={(quota) => write.mutate(quota)}
          />
          {write.data?.warning ? <Text style={styles.warn}>{write.data.warning}</Text> : null}
          {writeError ? <Text selectable style={styles.warn}>{writeError}</Text> : null}
          <SettingsCard>
            <SettingsRow label={i18n.t("quota.used", { used: status.slots.length, quota: status.quota })}
              hint={status.over.length ? i18n.t("quota.over", { count: status.over.length }) : undefined} />
            {occupants(status).map(({ pid, command, slots, over }) => (
              <SettingsRow key={String(pid)} label={pid === null ? i18n.t("quota.starting") : `PID ${pid}`} hint={command ?? undefined}>
                <Text style={styles.small}>
                  {[
                    slots.length ? i18n.t("quota.slots", { slots: list(i18n, slots.map(String)) }) : "",
                    over.length ? i18n.t("quota.overSlots", { slots: list(i18n, over.map(String)) }) : "",
                  ]
                    .filter(Boolean).join(" · ")}
                </Text>
              </SettingsRow>
            ))}
          </SettingsCard>
        </>
      ) : null}
    </SettingsSection>
  );
}

function QuotaEditor({ status, busy, onSave }: {
  status: QuotaStatus;
  busy: boolean;
  onSave(value: number | "default"): void;
}) {
  const i18n = useI18n();
  const [text, setText] = useState(String(status.quota));
  const value = Number(text.trim());
  const valid = /^\d+$/.test(text.trim()) && Number.isSafeInteger(value) && value > 0;
  return (
    <SettingsCard>
      <SettingsInput label={i18n.t("quota.input.label")} hint={i18n.t("quota.input.hint", { count: status.default })}
        initialValue={String(status.quota)} onChangeText={setText} disabled={busy}
        error={valid ? null : i18n.t("quota.input.invalid")} />
      {valid && value !== status.quota ? (
        <SettingsAction label={i18n.t("quota.change", { from: status.quota, count: value })} actionLabel={i18n.t("quota.save")}
          disabled={busy} onPress={() => onSave(value)} />
      ) : null}
      {status.configured !== null ? (
        <SettingsAction label={i18n.t("quota.useDefault")} actionLabel={i18n.t("quota.reset")} disabled={busy}
          onPress={() => onSave("default")} />
      ) : null}
    </SettingsCard>
  );
}
