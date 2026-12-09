// 定时刷新（server/refresh.ts）：每个项目各调一次 pg refresh --json，上一次没回来的这轮不调，「现在就调」的等它完了再跑一轮；
// 已有一轮在跑（{"skipped": true}）算正常；失败记日志（英文），同一个原因不重复记，好了记一句；超时写明停掉了。
// pg 换成假的。runRefresh（补测同一个 runGroup）用一个假 pg 脚本真跑一次。
// 跑法：npm test。
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, realpathSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fakePg } from "./pgenv.mts";

const home = realpathSync(mkdtempSync(join(tmpdir(), "pg-refresh-")));
after(() => rmSync(home, { recursive: true, force: true }));
// pg.ts 按 HOME 找 pg：先换 HOME 再 import
process.env.HOME = home;
process.env.USERPROFILE = home;
const { failure, makeRefresher, runRefresh } = await import("../server/refresh.ts");
type RunResult = Awaited<ReturnType<typeof runRefresh>>;

const ok = (stdout = '{"skipped": false}\n'): RunResult => ({ code: 0, stdout, stderr: "", timedOut: false });
const SKIPPED = '{"skipped": true}\n';
const bad = (stderr: string): RunResult => ({ code: 1, stdout: "", stderr, timedOut: false });
const PROJECTS = [
  { name: "商城", config: "/store/plans/shop-123456789a/config.json" },
  { name: "运维", config: "/store/plans/ops-123456789a/config.json" },
];

function fake(results: Record<string, RunResult[]>) {
  const calls: string[] = [];
  const logs: string[] = [];
  const refresher = makeRefresher({
    projects: async () => PROJECTS,
    run: async (config) => {
      calls.push(config);
      return results[config]?.shift() ?? ok();
    },
    log: (line) => logs.push(line),
  });
  return { refresher, calls, logs };
}

describe("一轮", () => {
  test("清理计划数据前结束正在跑的刷新，并挡住排队的刷新", async () => {
    const { name, config } = PROJECTS[0]!;
    const events: string[] = [];
    const refresher = makeRefresher({ projects: async () => PROJECTS, log: () => {},
      run: async (_config, signal) => {
        events.push("started");
        await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }));
        events.push("stopped");
        return ok();
      } });
    await Promise.all([refresher.now(name, config), refresher.now(name, config), refresher.pause(async () => {
      await refresher.tick();
      events.push("purged");
    })]);
    assert.deepEqual(events, ["started", "stopped", "purged"]);
  });

  test("每个项目各调一次；已有一轮在跑（返回 0）不记日志", async () => {
    const f = fake({ [PROJECTS[1]!.config]: [ok(SKIPPED)] });
    await f.refresher.tick();
    assert.deepEqual(f.calls, PROJECTS.map((p) => p.config));
    assert.deepEqual(f.logs, []);
  });
  test("上一次还没回来的项目这轮不调，别的照调", async () => {
    let release: (r: RunResult) => void = () => {};
    const calls: string[] = [];
    const refresher = makeRefresher({
      projects: async () => PROJECTS,
      run: (config) => {
        calls.push(config);
        if (config === PROJECTS[0]!.config && calls.length === 1) return new Promise((resolve) => (release = resolve));
        return Promise.resolve(ok());
      },
      log: () => {},
    });
    const first = refresher.tick();
    await new Promise((resolve) => setImmediate(resolve));
    await refresher.tick();
    assert.deepEqual(calls, [PROJECTS[0]!.config, PROJECTS[1]!.config, PROJECTS[1]!.config]);
    release(ok());
    await first;
    await refresher.tick();
    assert.equal(calls.filter((c) => c === PROJECTS[0]!.config).length, 2);
  });
  test("改了设置、补测完了现在就调一个项目：它正在跑就等它完了再跑一轮，等的时候又来的并进这一轮", async () => {
    const pending: ((r: RunResult) => void)[] = [];
    const calls: string[] = [];
    const refresher = makeRefresher({
      projects: async () => PROJECTS,
      run: (config) => {
        calls.push(config);
        return new Promise((resolve) => pending.push(resolve));
      },
      log: () => {},
    });
    const shop = PROJECTS[0]!;
    const first = refresher.now(shop.name, shop.config);
    let followed = false;
    const second = refresher.now(shop.name, shop.config).then(() => (followed = true));
    const third = refresher.now(shop.name, shop.config);
    assert.deepEqual(calls, [shop.config]);
    pending[0]!(ok());
    await first;
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual([calls, followed], [[shop.config, shop.config], false]);
    pending[1]!(ok());
    await Promise.all([second, third]);
    assert.equal(calls.length, 2);
  });
});

describe("失败", () => {
  test("记进日志带项目名和 pg 说的原因；同一个原因下一轮照调、不再记；换了原因再记；好了记一句", async () => {
    const shop = PROJECTS[0]!.config;
    const down = "shop 取远端失败：ssh: connect to host git.example port 22: Operation timed out";
    const f = fake({ [shop]: [bad(down), bad(down), bad("检查代码健康失败：x"), ok(), ok()] });
    for (let i = 0; i < 5; i++) await f.refresher.tick();
    assert.equal(f.calls.filter((c) => c === shop).length, 5);
    assert.deepEqual(f.logs, [
      `[refresh] 商城: pg refresh failed: ${down}`,
      "[refresh] 商城: pg refresh failed: 检查代码健康失败：x",
      "[refresh] 商城: pg refresh recovered",
    ]);
  });
  test("失败后撞上别人那一轮（跳过、返回 0）：不算好了，同一个原因接着不记", async () => {
    const shop = PROJECTS[0]!.config;
    const down = "shop 取远端失败：连不上";
    const f = fake({ [shop]: [bad(down), ok(SKIPPED), bad(down), ok()] });
    for (let i = 0; i < 4; i++) await f.refresher.tick();
    assert.deepEqual(f.logs, [`[refresh] 商城: pg refresh failed: ${down}`, "[refresh] 商城: pg refresh recovered"]);
  });
  test("原因：标准错误优先，没有就写退出码；超时写明停掉了；调都没调起来的也记", async () => {
    assert.equal(failure(ok()), null);
    assert.equal(failure({ code: 2, stdout: "", stderr: "", timedOut: false }), "exit code 2");
    assert.equal(failure({ code: null, stdout: "", stderr: "", timedOut: true }, 20 * 60_000), "timed out after 20 min; stopped, will retry next round");
    const logs: string[] = [];
    const refresher = makeRefresher({
      projects: async () => PROJECTS.slice(0, 1),
      run: async () => {
        throw new Error("spawn ENOENT");
      },
      log: (line) => logs.push(line),
    });
    await refresher.tick();
    assert.deepEqual(logs, ["[refresh] 商城: pg refresh failed: spawn ENOENT"]);
  });
  test("项目列表读不了：记一次，好了接着调", async () => {
    const logs: string[] = [];
    let broken = true;
    const calls: string[] = [];
    const refresher = makeRefresher({
      projects: async () => {
        if (broken) throw new Error("projects.json 不是 JSON");
        return PROJECTS.slice(0, 1);
      },
      run: async (config) => {
        calls.push(config);
        return ok();
      },
      log: (line) => logs.push(line),
    });
    await refresher.tick();
    await refresher.tick();
    broken = false;
    await refresher.tick();
    assert.deepEqual(logs, ["[refresh] cannot read the local project list: projects.json 不是 JSON"]);
    assert.deepEqual(calls, [PROJECTS[0]!.config]);
  });
});

describe("真跑一次（假 pg）", () => {
  test("带上 --json、--config，不设 PG_LANG，收标准输出、标准错误和退出码", async () => {
    fakePg(home, `
import sys
sys.stdout.buffer.write(("args: " + " ".join(sys.argv[1:]) + "\\n").encode())
sys.stderr.buffer.write("坏了\\n".encode())
sys.exit(3)
`);
    const r = await runRefresh("/store/plans/shop-123456789a/config.json");
    assert.deepEqual(r, { code: 3, stdout: "args: refresh --json --config /store/plans/shop-123456789a/config.json\n", stderr: "坏了\n", timedOut: false });
  });
  test("超时：连它起的子进程一起停掉", { timeout: 5_000 }, async ({ mock, signal }) => {
    const pidFile = join(home, "child.pid");
    fakePg(home, `
from pathlib import Path
import subprocess
import sys
child = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(30)"])
Path("child.pid").write_text(str(child.pid))
child.wait()
`);
    // 真实进程用真实时钟轮询，刷新期限由测试推进。
    const poll = delay;
    mock.timers.enable({ apis: ["setTimeout"] });
    const running = runRefresh("/store/plans/shop-123456789a/config.json", 500, signal);
    while (!statSync(pidFile, { throwIfNoEntry: false })?.size) await poll(10, undefined, { signal });
    const child = Number(readFileSync(pidFile, "utf8").trim());
    assert.ok(Number.isInteger(child) && child > 0, "假 pg 应登记子进程的 PID");
    process.kill(child, 0);
    mock.timers.tick(500);
    assert.equal((await running).timedOut, true);
    for (;;) {
      try {
        process.kill(child, 0);
      } catch (error) {
        assert.equal((error as NodeJS.ErrnoException).code, "ESRCH");
        break;
      }
      await poll(10, undefined, { signal });
    }
  });
});
