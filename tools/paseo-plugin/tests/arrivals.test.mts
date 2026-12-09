// Paseo 新项目怎么认（watchProjects）、认出来以后怎么办（createArrivals）：订阅和 RPC 都是假的。
import assert from "node:assert/strict";
import { test } from "node:test";
import { createArrivals, type ProjectEvent, watchProjects } from "../client/arrivals.ts";

const p = (projectId: string) => ({ projectId, projectDisplayName: projectId, projectRootPath: `/w/${projectId}` });
const up = (id: string, generation?: string): ProjectEvent => ({ kind: "upsert", project: p(id), generation });
const tick = () => new Promise((resolve) => setImmediate(resolve));

/** lists 依次是每次 list() 的结果（null 表示失败）；steps 里数组是一批事件，"list" 是让下一次 list() 回来。 */
async function watch(lists: (string[] | null)[], steps: (ProjectEvent[] | "list")[]) {
  let emit: (event: ProjectEvent) => void = () => {};
  const waiting: (() => void)[] = [];
  const found: string[] = [];
  let changes = 0;
  const source = {
    list: () =>
      new Promise<{ projects: ReturnType<typeof p>[] }>((resolve, reject) => {
        const ids = lists.shift();
        waiting.push(() => (ids ? resolve({ projects: ids.map(p) }) : reject(new Error("offline"))));
      }),
    subscribe: (handler: (event: ProjectEvent) => void) => ((emit = handler), () => {}),
  };
  watchProjects(source, (project) => found.push(project.projectId), () => changes++);
  for (const step of steps) {
    if (step === "list") waiting.shift()?.();
    else for (const event of step) emit(event);
    await tick();
  }
  return { found, changes };
}

test("认新项目：先缓冲到已知编号播种完；播种失败一条都不当新的；重连重新播种，断开期间加的不算新", async () => {
  const cases: [string, (string[] | null)[], (ProjectEvent[] | "list")[], string[]][] = [
    ["播种前来的事件等播种完再认，已知的（改名）不算", [["a"]], [[up("a"), up("b")], "list", [up("c"), up("b")]], ["b", "c"]],
    ["移除后同一编号再来，算新的", [["a"]], ["list", [{ kind: "remove", projectId: "a" }, up("a")]], ["a"]],
    ["播种失败：缓冲丢掉，之后的也不认", [null], [[up("b")], "list", [up("c")]], []],
    ["播种失败后重连：重新播种，之后的照常认", [null, ["a", "d"]], [[up("b", "g1")], "list", [up("d", "g2")], "list", [up("e", "g2")]], ["e"]],
    ["重连：断开期间加的进已知编号，不弹", [["a"], ["a", "b"]], [[up("a", "g1")], "list", [up("b", "g2")], "list", [up("c", "g2")]], ["c"]],
  ];
  for (const [name, lists, steps, expected] of cases) {
    const { found, changes } = await watch(lists, steps);
    assert.deepEqual(found, expected, name);
    assert.equal(changes, steps.flatMap((s) => (s === "list" ? [] : s)).length, `${name}：每条事件都叫界面重取`);
  }
});

type Adopted = { ok: boolean; skipped: boolean; name: string | null; project: string | null; error: { code: string } | null };

test("认出来以后：没接入没忽略的弹提示条；开了自动接入的 Git 项目直接接，结果只弹一次", async () => {
  const ok: Adopted = { ok: true, skipped: false, name: "A", project: "a-dir", error: null };
  const cases: [string, { kind?: "git" | "non_git"; ignored?: boolean; listed?: boolean; auto?: boolean; adopt?: Adopted | Error }, string][] = [
    ["Paseo 里有、候选里没有（已接入）：不提示", { listed: false }, ""],
    ["忽略过：不提示", { ignored: true }, ""],
    ["没开自动接入：提示条", {}, "banner"],
    ["开了自动接入，普通文件夹：照样提示条，不接", { kind: "non_git", auto: true }, "banner"],
    ["自动接上了：轻提示带新项目", { auto: true, adopt: ok }, "adopted:A:a-dir"],
    ["服务端跳过：退回提示条", { auto: true, adopt: { ...ok, skipped: true } }, "banner"],
    ["服务端回错：轻提示带原因", { auto: true, adopt: { ...ok, ok: false, error: { code: "x" } } }, "failed:A:x"],
    ["调用出错：轻提示带消息", { auto: true, adopt: new Error("boom") }, "failed:a:boom"],
  ];
  for (const [name, c, expected] of cases) {
    const calls: string[] = [];
    const candidate = { projectId: "a", name: "a", root: "/w/a", kind: c.kind ?? "git", nonEmpty: true, ignored: !!c.ignored };
    const arrivals = createArrivals({
      candidates: async () => ({ projects: c.listed === false ? [] : [candidate] }),
      autoAdopt: async () => !!c.auto,
      adopt: async (id) => {
        calls.push(id);
        if (c.adopt instanceof Error) throw c.adopt;
        return c.adopt as never;
      },
    });
    await arrivals.arrive(p("a"));
    await arrivals.arrive(p("a"));
    const { banners } = arrivals.get();
    const notices = arrivals.take().map((n) => [n.kind, n.name, n.kind === "adopted" ? n.project : (n.problem?.code ?? n.reason)].join(":"));
    const got = banners.length ? `banner${banners.length > 1 ? "×" + banners.length : ""}` : (notices[0] ?? "");
    assert.equal(got, expected, name);
    assert.deepEqual(arrivals.take(), [], `${name}：轻提示拿走一次就没了`);
    if (expected === "banner") {
      arrivals.dismiss("a");
      assert.deepEqual(arrivals.get().banners, [], `${name}：接入或忽略后收起`);
    }
    if (c.kind === "non_git" || !c.auto) assert.deepEqual(calls, [], `${name}：没调接入`);
  }
});
