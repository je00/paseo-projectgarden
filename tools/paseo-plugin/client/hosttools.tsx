// 宿主没给会话注入看板工具时的提示（步「看板工具没注入时提示」）：入口起一份模块级的宿主配置（startHostTools），
// 启动时读一次，订阅 status.daemon_config_changed 后推来就换、每次（重新）连上再读；宿主没有这个订阅时确认框打开时再读一次。
// 项目页顶上一行轻提示（总开关关了、锁住了），派会话确认框里照这次派发要的工具提醒，缺了不派的由确认框禁用派出。
// 判定在 shared/hosttools.ts；读不到一律当未知，不提示、不拦。「立即开启」只在点了时发两键补丁，照返回的配置复核。
import type { PluginClientContext } from "@getpaseo/plugin/client";
import { useToast } from "@getpaseo/plugin/client/ui";
import { useState, useSyncExternalStore } from "react";
import type { DispatchKind, PlanMode } from "../shared/board";
import { ENABLE_TOOLS_PATCH, type ToolBlock, toolBlock, type ToolNeed, toolNeed, toolSwitch } from "../shared/hosttools";
import { useI18n } from "./i18n";
import type { Styles } from "./style";
import { HintRow, MiniButton, WarnRow } from "./toolchain";

type Paseo = PluginClientContext["paseo"];
/** 点「立即开启」的结果：开了、宿主回的配置还是没开、调用被拒（原因）。 */
type Enabled = "on" | "not-on" | { error: string };
type Reason = { issues?: { message?: unknown }[] } | null;
// 类型参数用别名：插件检查把小写开头的尖括号当网页写法
type SetTimeout = typeof setTimeout;
type Timer = ReturnType<SetTimeout>;
type Never = never;

/** 读一次宿主配置最多等这么久，过了当未知。 */
const READ_TIMEOUT_MS = 10_000;

let paseo: Paseo | null = null;
/** 宿主的整份配置；没读到、读失败是 undefined（判成未知）。 */
let config: unknown;
/** 推来的、补丁回的配置作废更早发出去还没回的读取。 */
let generation = 0;
let observed = false;
let enabling: Promise<Enabled> | null = null;
const listeners = new Set<() => void>();

function apply(next: unknown): void {
  config = next;
  for (const listener of [...listeners]) listener();
}

function replace(next: unknown): void {
  generation += 1;
  apply(next);
}

async function load() {
  const api = paseo;
  if (!api) return;
  const at = ++generation;
  let timer: Timer | undefined;
  const late = new Promise<Never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${READ_TIMEOUT_MS / 1000} seconds`)), READ_TIMEOUT_MS);
  });
  let next: unknown;
  try {
    next = (await Promise.race([api.config.get(), late])).config;
  } catch (error) {
    console.error(`[hosttools] config.get failed: ${String(error)}`);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
  if (paseo === api && at === generation) apply(next);
}

/** 插件入口起；返回清理（撤订阅、清配置）。 */
export function startHostTools(client: PluginClientContext): () => void {
  paseo = client.paseo;
  let release: (() => void) | null = null;
  try {
    const observation = client.paseo.observeEvents?.(["status.daemon_config_changed"]);
    if (observation) {
      observed = true;
      const off = observation.subscribe({
        // 开订阅时和每次断线重连后各来一次，不带配置：重读
        snapshot: () => void load(),
        update(message) {
          const payload = message.type === "status" ? (message.payload as { status?: string; config?: unknown }) : null;
          if (payload?.status === "daemon_config_changed" && payload.config) replace(payload.config);
        },
        error: (error) => console.error(`[hosttools] config subscription failed: ${String(error)}`),
      });
      release = () => {
        off();
        void observation.release();
      };
    }
  } catch (error) {
    console.error(`[hosttools] can't watch config changes: ${String(error)}`);
  }
  void load();
  return () => {
    release?.();
    paseo = null;
    observed = false;
    replace(undefined);
  };
}

/** 宿主不推配置变化时，派会话确认框打开时调一次。 */
export function refreshHostTools(): void {
  if (!observed) void load();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function current(): unknown {
  return config;
}

function useHostConfig(): unknown {
  return useSyncExternalStore(subscribe, current, current);
}

/** 补丁被拒的原因：ZodError 取第一条，别的取报错第一行。 */
function reasonOf(error: unknown): string {
  const issue = (error as Reason)?.issues?.[0]?.message;
  const text = typeof issue === "string" ? issue : error instanceof Error ? error.message : String(error);
  return (text.split("\n")[0] ?? "").slice(0, 200);
}

/** 两处按钮共用一次补丁，没回来之前再点不重发。 */
function enableTools(): Promise<Enabled> {
  enabling ??= (async (): Promise<Enabled> => {
    const api = paseo;
    if (!api) return { error: "Paseo isn't connected" };
    try {
      const out = await api.config.patch(ENABLE_TOOLS_PATCH);
      if (paseo === api) replace(out.config);
      return toolSwitch(out.config) === "on" ? "on" : "not-on";
    } catch (error) {
      return { error: reasonOf(error) };
    }
  })().finally(() => {
    enabling = null;
  });
  return enabling;
}

function useEnable() {
  const i18n = useI18n();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null as string | null);
  const run = () => {
    setBusy(true);
    setError(null);
    void enableTools().then((out) => {
      setBusy(false);
      if (out === "on") toast.show(i18n.t("hosttools.enabled"), { variant: "success" });
      else setError(out === "not-on" ? i18n.t("hosttools.notOn") : i18n.t("hosttools.failed", { error: out.error }));
    });
  };
  const button = (styles: Styles) => (
    <MiniButton label={i18n.t(busy ? "hosttools.enabling" : "hosttools.enable")} busy={busy} styles={styles} onPress={run} />
  );
  return { error, button };
}

/** 项目页顶栏下面：总开关关了给原因、设置路径和「立即开启」，锁住了只给手动办法；开了、判不出不出。 */
export function HostToolsHint({ styles }: { styles: Styles }) {
  const i18n = useI18n();
  const state = toolSwitch(useHostConfig());
  const enable = useEnable();
  if (state !== "off" && state !== "locked") return null;
  return (
    <HintRow
      dot={styles.p.warning}
      text={i18n.t(`hosttools.hint.${state}`)}
      note={i18n.t(state === "off" ? "hosttools.where" : "hosttools.manual")}
      error={enable.error}
      styles={styles}
    >
      {state === "off" ? enable.button(styles) : null}
    </HintRow>
  );
}

/** 确认框里这次派发拿不到要的看板工具：要什么、卡在哪；拿得到、判不出、不用看板工具是 null。need.blocks 的由确认框禁用派出。 */
export interface DispatchTools {
  need: ToolNeed;
  block: ToolBlock;
}

export function useDispatchTools(
  kind: DispatchKind | null,
  mode: PlanMode | null | undefined,
  auto: boolean,
  provider: string | null | undefined,
): DispatchTools | null {
  const config = useHostConfig();
  const need = kind ? toolNeed(kind, mode, auto) : null;
  const block = toolBlock(config, provider, need);
  return need && block ? { need, block } : null;
}

/** 确认框原因行下面：卡在哪一句、对这次派发的影响一句，下面给办法；总开关关了带「立即开启」。provider 是家名。 */
export function DispatchToolsWarn({ tools, provider, styles }: { tools: DispatchTools; provider: string; styles: Styles }) {
  const i18n = useI18n();
  const enable = useEnable();
  const { need, block } = tools;
  const cause = block === "provider" ? i18n.t("hosttools.dispatch.provider", { provider }) : i18n.t(`hosttools.hint.${block}`);
  const effect = i18n.t(need.blocks ? "hosttools.dispatch.blocks" : "hosttools.dispatch.ask");
  const fix = { off: "hosttools.where", locked: "hosttools.manual", provider: "hosttools.dispatch.providerFix" } as const;
  return (
    <WarnRow text={i18n.t("hosttools.dispatch.line", { cause, effect })} note={i18n.t(fix[block])} error={enable.error} styles={styles}>
      {block === "off" ? enable.button(styles) : null}
    </WarnRow>
  );
}
