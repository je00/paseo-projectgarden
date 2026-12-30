// 计划同步（shared/sync.ts、server/sync.ts）：项目页那一组画什么、三档怎么交给 pg、公开或看不出的仓库先问、
// 立即同步、全局「确认的私有仓默认开启同步」。前几条用假的 pg 记下调了什么；最后几条跑真 pg（本仓库 tools/pgtool 的源码），
// 远端是临时目录里的裸仓库，临时 HOME 和 PASEO_HOME。
// 跑法：npm test。
import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { fakePg, pgEnv } from "./pgenv.mts";

const env = pgEnv("pg-sync-");
after(() => env.cleanup());

const shared = await import("../shared/sync.ts");
const { confirmOrigin, pickSync, saveCustom, syncBanner, syncSetArgs, planSyncSchema } = shared;
const server = await import("../server/sync.ts");
const { pushSync, setSync, syncDefault, handleSyncDefault, handleSyncPush, handleSyncSet } = server;
const { freshData, getBoard, refresh } = await import("../server/board.ts");
const { inboxDeps } = await import("../server/inbox.ts");
const { runPgResult } = await import("../server/pg.ts");
type PortfolioProject = Awaited<ReturnType<typeof import("../server/projects.ts").portfolio>>[number];

const sync = (over: Record<string, unknown> = {}) => planSyncSchema.parse({ mode: "origin", ...over });

// ---------- 项目页那一组 ----------

test("仅存本机、同步正常的不画；冲突最先，其次待同步，再次同步失败", () => {
  assert.equal(syncBanner(undefined), null);
  assert.equal(syncBanner(sync({ mode: "local", pending_commits: 3, last_error: "x" })), null);
  assert.equal(syncBanner(sync()), null);
  assert.deepEqual(syncBanner(sync({ conflict: true, conflict_files: ["PLAN.md", "steps/a.md"], pending_commits: 2, last_error: "两边都改了" })), {
    kind: "conflict",
    files: ["PLAN.md", "steps/a.md"],
    error: "两边都改了",
  });
  assert.deepEqual(syncBanner(sync({ pending_commits: 2, last_error: "访问远端超时" })), {
    kind: "pending",
    count: 2,
    error: "访问远端超时",
  });
  assert.deepEqual(syncBanner(sync({ mode: "custom", last_error: "远端拒收计划引用 refs/pg/plan" })), {
    kind: "failed",
    error: "远端拒收计划引用 refs/pg/plan",
  });
});

test("旧版 pg 少给、给错的键补成默认的，不拖垮整份数据", () => {
  assert.deepEqual(planSyncSchema.parse({ mode: "别的", pending_commits: "两个" }), {
    mode: "local",
    ref: null,
    url: null,
    visibility: "unknown",
    visibility_confirmed: false,
    private_default: false,
    pending_commits: 0,
    remote_head: null,
    conflict: false,
    conflict_files: [],
    last_synced_at: null,
    last_error: null,
  });
});

// ---------- 三档交给 pg ----------

test("三档的参数：项目仓库确认了才带 --confirm-private，私有远端要地址、引用不填不带", () => {
  assert.deepEqual(syncSetArgs({ project: "p", mode: "local" }), ["plan", "sync", "set", "local"]);
  assert.deepEqual(syncSetArgs({ project: "p", mode: "origin" }), ["plan", "sync", "set", "origin"]);
  assert.deepEqual(syncSetArgs({ project: "p", mode: "origin", confirm: true }), ["plan", "sync", "set", "origin", "--confirm-private"]);
  assert.deepEqual(syncSetArgs({ project: "p", mode: "custom", url: "  " }), { code: "sync-url-missing", params: {}, detail: null });
  assert.deepEqual(syncSetArgs({ project: "p", mode: "custom", url: " ssh://h/x.git ", ref: " " }), ["plan", "sync", "set", "ssh://h/x.git"]);
  assert.deepEqual(syncSetArgs({ project: "p", mode: "custom", url: "ssh://h/x.git", ref: "refs/pg/mine" }), [
    "plan",
    "sync",
    "set",
    "ssh://h/x.git",
    "--ref",
    "refs/pg/mine",
  ]);
});

const MANAGED = {
  name: "甲",
  config: "/store/plans/a/config.json",
  root: "/code/a",
  repos: [],
  main: "main",
  readFirst: {},
  key: "local:1",
  keys: ["local:1"],
  plan: "/store/plans/a",
  language: "zh",
} satisfies PortfolioProject;

/** 假 pg：按参数回，记下每一次调用和重取；带了界面语言的记在 langs（PG_LANG）。 */
function fake(answer: (args: string[]) => { code: number; stdout?: string; stderr?: string }, project: PortfolioProject | null = MANAGED) {
  const calls: string[] = [];
  const langs: (string | undefined)[] = [];
  return {
    calls,
    langs,
    deps: {
      project: async () => project,
      pg: async (args: string[], lang?: string) => {
        calls.push(args.join(" "));
        langs.push(lang);
        const out = answer(args);
        return { code: out.code, stdout: out.stdout ?? "", stderr: out.stderr ?? "" };
      },
      refresh: async () => void calls.push("refresh"),
    },
  };
}

const ASK = "隐藏引用可被有代码仓读取权的人取到。仓库公开或无法确认可见性；确认开启请用 --confirm-private，或选自定义私有远端";
const CFG = `--config ${MANAGED.config}`;

test("验收 2：私有仓选「项目仓库」、改回仅存本机都一次改上，不问，保存后重取", async () => {
  for (const mode of ["origin", "local"] as const) {
    const { calls, deps } = fake(() => ({ code: 0 }));
    assert.deepEqual(await pickSync((input) => setSync(deps, input), "甲", mode), { kind: "done" });
    assert.deepEqual(calls, [`plan sync set ${mode} ${CFG}`, "refresh"]);
  }
});

test("验收 2：公开或看不出的先问；取消什么也不调，确认才带 --confirm-private 改上", async () => {
  for (const visibility of ["public", "unknown"]) {
    const { calls, deps } = fake((args) =>
      args.includes("show")
        ? { code: 0, stdout: JSON.stringify({ visibility }) }
        : args.includes("--confirm-private")
          ? { code: 0 }
          : { code: 2, stderr: ASK },
    );
    const set = (input: Parameters<typeof setSync>[1]) => setSync(deps, input);
    assert.deepEqual(await pickSync(set, "甲", "origin"), { kind: "ask", visibility });
    // 问的时候 pg 没改：只调了一次 set 和一次 show，没重取；点取消界面只关提示，到这里为止就是取消的全部调用
    assert.deepEqual(calls, [`plan sync set origin ${CFG}`, `plan sync show --json ${CFG}`]);
    // 点「仍然开启」
    assert.deepEqual(await confirmOrigin(set, "甲"), { kind: "done" });
    assert.deepEqual(calls.slice(2), [`plan sync set origin --confirm-private ${CFG}`, "refresh"]);
  }
});

test("选私有远端先填地址，保存才交；pg 拒了带原话", async () => {
  const { calls, deps } = fake((args) =>
    args.includes("ssh://bad/x.git") ? { code: 2, stderr: "读不了远端 ssh://bad/x.git（仓库不存在、不可达或无权限）" } : { code: 0 },
  );
  const set = (input: Parameters<typeof setSync>[1]) => setSync(deps, input);
  assert.deepEqual(await pickSync(set, "甲", "custom"), { kind: "draft" });
  assert.deepEqual(calls, []);
  assert.deepEqual(await saveCustom(set, "甲", "ssh://h/x.git", "refs/pg/mine"), { kind: "done" });
  assert.deepEqual(calls, [`plan sync set ssh://h/x.git --ref refs/pg/mine ${CFG}`, "refresh"]);
  assert.deepEqual(await saveCustom(set, "甲", "ssh://bad/x.git", ""), {
    kind: "error",
    error: { code: "pg-failed", params: {}, detail: "读不了远端 ssh://bad/x.git（仓库不存在、不可达或无权限）" },
  });
});

test("列表里没有的项目不调 pg", async () => {
  const gone = fake(() => ({ code: 0 }), null);
  const out = await setSync(gone.deps, { project: "甲", mode: "local" });
  assert.equal(out.ok, false);
  assert.deepEqual(out.error, { code: "project-not-local", params: { project: "甲" }, detail: null });
  assert.deepEqual((await pushSync(gone.deps, "乙")).error, { code: "project-not-local", params: { project: "乙" }, detail: null });
  assert.deepEqual(gone.calls, []);
});

test("立即同步：成没成都重取（横条跟着变），没成带 pg 的原话", async () => {
  const ok = fake(() => ({ code: 0 }));
  assert.deepEqual(await pushSync(ok.deps, "甲"), { ok: true, error: null });
  assert.deepEqual(ok.calls, [`plan push ${CFG}`, "refresh"]);
  const bad = fake(() => ({ code: 3, stderr: "远端拒收计划引用 refs/pg/plan：deny\n可改用「仅本机」或「自定义私有远端」。" }));
  assert.deepEqual(await pushSync(bad.deps, "甲"), {
    ok: false,
    error: { code: "pg-failed", params: {}, detail: "远端拒收计划引用 refs/pg/plan：deny\n可改用「仅本机」或「自定义私有远端」。" },
  });
  assert.deepEqual(bad.calls, [`plan push ${CFG}`, "refresh"]);
});

test("全局开关：给了就改，null 只读；改不上读回原值并带原话", async () => {
  let on = false;
  const deps = {
    pg: async (args: string[]) => {
      if (args.at(-1) === "on") {
        on = true;
        return { code: 0, stdout: "", stderr: "" };
      }
      return { code: 2, stdout: "", stderr: "写不了" };
    },
  };
  const read = async () => on;
  assert.deepEqual(await syncDefault(deps, null, read), { on: false, error: null });
  assert.deepEqual(await syncDefault(deps, true, read), { on: true, error: null });
  assert.deepEqual(await syncDefault(deps, false, read), { on: true, error: { code: "pg-failed", params: {}, detail: "写不了" } });
});

test("改东西的调用把界面语言交给 pg（PG_LANG），读的不带", async () => {
  const { calls, langs, deps } = fake((args) => (args.includes("show") ? { code: 0, stdout: "{}" } : args.includes("--confirm-private") ? { code: 0 } : { code: 2, stderr: ASK }));
  await setSync(deps, { project: "甲", mode: "origin", lang: "en" });
  await pushSync(deps, "甲", "en");
  assert.deepEqual(
    calls.filter((c) => c !== "refresh").map((c, i) => [c, langs[i]]),
    [
      [`plan sync set origin ${CFG}`, "en"],
      [`plan sync show --json ${CFG}`, undefined],
      [`plan push ${CFG}`, "en"],
    ],
  );
});

// ---------- 真 pg ----------

async function plan(id: string) {
  const shown = await getBoard();
  return shown.data?.projects.find((p) => p.id === id)?.plan_sync;
}

test("真 pg：确认后同步到隐藏引用；私有远端读得回，推不上去时看板记待同步和原话", async () => {
  const remote = env.bare("alpha");
  const root = env.repo("alpha", remote);
  const init = await runPgResult(["plan", "init", "--root", root, "--name", "甲"]);
  assert.equal(init.code, 0, init.stderr);
  await refresh();
  assert.equal((await plan("甲"))?.mode, "local");

  // 本地路径的远端看不出公开私有：问，pg 没改
  assert.deepEqual(await pickSync(handleSyncSet, "甲", "origin"), { kind: "ask", visibility: "unknown" });
  assert.equal((await plan("甲"))?.mode, "local");
  // 确认：改上，本机有一个提交待同步；立即同步推到代码仓库的 refs/pg/plan
  assert.deepEqual(await confirmOrigin(handleSyncSet, "甲"), { kind: "done" });
  assert.equal((await plan("甲"))?.mode, "origin");
  assert.ok(((await plan("甲"))?.pending_commits ?? 0) > 0);
  assert.deepEqual(await handleSyncPush({ project: "甲" }), { ok: true, error: null });
  assert.equal((await plan("甲"))?.pending_commits, 0);
  assert.match(env.git(remote, "for-each-ref", "refs/pg/plan"), /refs\/pg\/plan/);

  // 收件箱写操作在 pgtool 里跟别的计划写入同一条路（同步到隐藏引用由 test_external_plans.py 实测），
  // 版本过期被拒、办完、撤回由 test_inbox.py 和 inbox.test.mts 测，备注经标准输入原样到 pg 由最后一条替身测。

  // 自定义引用的推送由 pgtool 的 test_external_plans.py 实测，这里验设置读回和掉线后的看板。
  const ownRemote = env.bare("plans");
  assert.deepEqual(await saveCustom(handleSyncSet, "甲", ownRemote, "refs/pg/mine"), { kind: "done" });
  const saved = await plan("甲");
  assert.equal(saved?.mode, "custom");
  assert.equal(saved?.url, ownRemote);
  assert.equal(saved?.ref, "refs/pg/mine");
  rmSync(ownRemote, { recursive: true, force: true });
  const failed = await handleSyncPush({ project: "甲" });
  assert.equal(failed.ok, false);
  assert.ok(failed.error);
  const after = await plan("甲");
  assert.ok((after?.pending_commits ?? 0) > 0);
  assert.ok(after?.last_error, "看板上记着上次同步的原话");
  assert.notEqual(syncBanner(after), null);
});

test("真 pg：全局「确认的私有仓默认开启同步」改了读得回", async () => {
  assert.deepEqual(await handleSyncDefault({ on: null }), { on: false, error: null });
  assert.deepEqual(await handleSyncDefault({ on: true }), { on: true, error: null });
  assert.deepEqual(await handleSyncDefault({ on: false }), { on: false, error: null });
});

// 从这里起：把 pg 换成只报 PG_LANG、参数和标准输入的替身（退出码 3），后面不能再用真 pg
test("界面语言交给 pg：改东西的设 PG_LANG，后台的不设；收件箱备注经标准输入原样到 pg", async () => {
  fakePg(env.profile, `
import os
import sys
lang = os.environ.get("PG_LANG", "none")
sys.stderr.buffer.write(("lang=" + lang + " " + " ".join(sys.argv[1:]) + "\\n").encode())
sys.stderr.buffer.write(sys.stdin.buffer.read())
sys.exit(3)
`);
  assert.match((await handleSyncDefault({ on: true, lang: "en" })).error?.detail ?? "", /^lang=en plan sync default on$/);
  assert.match((await runPgResult(["refresh"])).stderr, /^lang=none refresh/);
  // 引号、反引号、$、竖线、换行、代码块都不经 shell
  const note = 'Checked: "quoted" `ticks` $HOME | pipe\n\n- second line\n```\necho $(whoami)\n```';
  const done = await inboxDeps.run(["inbox", "done", "check", "--rev", "0123456789ab"], note, "en");
  assert.equal(done.code, 3);
  assert.equal(done.stderr, `lang=en inbox done check --rev 0123456789ab\n${note}`);
});

test("看板超时留着上次的数据，派活前的重取说得出是超时，好了就清掉", async () => {
  const last = await getBoard();
  assert.ok(last.data);
  const layers = join(env.profile, "layers.json");
  fakePg(env.profile, `
import pathlib
import sys
import time
layers = pathlib.Path.home() / "layers.json"
deadline = time.monotonic() + 30
# 装跑不完的 pg，等着被停掉。Windows 只停得掉外层 pg.cmd，这里得自己退出，不然占着临时目录删不掉
while not layers.exists():
    if time.monotonic() > deadline:
        sys.exit(1)
    time.sleep(0.05)  # wait: 等 layers.json 出现
sys.stdout.buffer.write(layers.read_bytes())
`);
  await refresh(1_000);
  const stale = await getBoard();
  assert.equal(stale.data, last.data);
  assert.equal(stale.at, last.at);
  assert.equal(stale.error?.code, "pg-timeout");
  assert.deepEqual(await freshData(1_000), {
    error: { code: "board-unavailable", params: {}, detail: "pg timed out after 1 seconds" },
  });

  writeFileSync(layers, JSON.stringify(last.data));
  assert.ok("data" in (await freshData()));
  assert.equal((await getBoard()).error, null);
});
