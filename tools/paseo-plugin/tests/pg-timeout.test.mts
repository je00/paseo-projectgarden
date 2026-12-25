// 替身 pg 在临时 HOME 里照 mode 文件装慢、装坏，验超时和真出错报的不是同一句。
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { problemText } from "../client/problem.ts";
import { EN, ZH } from "./i18n.mts";
import { fakePg, pgEnv } from "./pgenv.mts";

const env = pgEnv("pg-timeout-");
after(() => env.cleanup());
const { freshData, getBoard, refresh } = await import("../server/board.ts");
const { pgError, pgProblem, runPg } = await import("../server/pg.ts");

const SHORT_MS = 300;
const mode = (name: "ok" | "slow" | "broken" | "flood") => writeFileSync(join(env.profile, "mode"), name);

before(async () => {
  mode("ok");
  const layers = await runPg(["groups", "--layers"]);
  writeFileSync(join(env.profile, "layers.json"), layers);
  fakePg(env.profile, `
import pathlib
import sys
import time
here = pathlib.Path.home()
mode = (here / "mode").read_text()
if mode == "slow":
    time.sleep(5)
if mode == "broken":
    sys.exit("first line\\nplan is broken")
if mode == "flood":
    sys.stdout.write("x" * (65 * 1024 * 1024))
sys.stdout.write((here / "layers.json").read_text())
`);
});

async function caughtFrom(run: Promise<unknown>): Promise<unknown> {
  return run.then(() => assert.fail("该抛错"), (caught: unknown) => caught);
}

test("runPg 到点被停报 pg-timeout，pg 自己出错和输出超限照旧报 pg-failed", async () => {
  mode("slow");
  const late = await caughtFrom(runPg(["groups"], 1_000));
  assert.deepEqual(pgProblem(late), { code: "pg-timeout", params: { seconds: 1 }, detail: null });
  assert.equal(problemText(ZH, pgProblem(late)), "pg 跑了 1 秒没完");
  assert.equal(problemText(EN, pgProblem(late)), "pg timed out after 1 seconds");
  assert.equal(pgError(late), "pg timed out after 1 seconds", "日志里也写明是超时");

  mode("broken");
  assert.deepEqual(pgProblem(await caughtFrom(runPg(["groups"]))), { code: "pg-failed", params: {}, detail: "plan is broken" });

  mode("flood");
  const flooded = pgProblem(await caughtFrom(runPg(["groups"])));
  assert.equal(flooded.code, "pg-failed");
  assert.match(flooded.detail ?? "", /maxBuffer/);
});

test("看板超时留着上次的数据，派活前的重取说得出是超时，好了就清掉", async () => {
  mode("ok");
  await refresh();
  const good = await getBoard();
  assert.ok(good.data);
  assert.equal(good.error, null);

  mode("slow");
  await refresh(SHORT_MS);
  const stale = await getBoard();
  assert.equal(stale.data, good.data);
  assert.equal(stale.at, good.at);
  assert.equal(stale.error?.code, "pg-timeout");

  const fresh = await freshData(1_000);
  assert.deepEqual(fresh, { error: { code: "board-unavailable", params: {}, detail: "pg timed out after 1 seconds" } });

  mode("ok");
  assert.ok("data" in (await freshData()));
  assert.equal((await getBoard()).error, null);
});
