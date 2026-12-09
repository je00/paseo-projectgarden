// 附件的服务端（server/attachments.ts、server/attachment-cache.ts）：路径先过一遍、几条 RPC 怎么调 pg 和回什么、凭票取字节、
// 交互小样注入的策略、文本截断、只读副本的落点、权限、复用和淘汰。pg 换成假的，不起子进程；副本写进临时目录。
import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { describe, test } from "node:test";
import { TEXT_LIMIT } from "../shared/attachments.ts";
import { attachmentCache, cacheName, RECENT_MS, SWEEP_EVERY_MS, TAB_HTML_MAX, TMP_STALE_MS, UNUSED_MS } from "../server/attachment-cache.ts";
import { type AttachmentDeps, attachmentHandlers, FRAME_HEAD, plainText, safePath } from "../server/attachments.ts";
import { attachmentHint } from "../server/dispatch.ts";
import { full, req, step } from "./fixtures.mts";

const META = { name: "a.png", owner_kind: "step", owner: "s", kind: "image", mime: "image/png", size: 3, digest: "d1" } as const;

function fake(over: Partial<AttachmentDeps> = {}) {
  const calls: string[][] = [];
  const deps: AttachmentDeps = {
    config: async (project) => (project === "p" ? "/plans/p/config.json" : null),
    run: async (args) => {
      calls.push(args);
      const rows = args.filter((arg) => /^(assets\/|draft:)/.test(arg)).map((path) =>
        path.endsWith("/a.png") ? { path, found: true, ...META, referenced_by: ["steps/s.md"] } : { path, found: false });
      return { code: 0, stdout: JSON.stringify(rows), stderr: "" };
    },
    bytes: async (args) => {
      calls.push(args);
      return args[2]!.endsWith("gone.png")
        ? { code: 1, stdout: Buffer.alloc(0), stderr: "Attachment not found" }
        : { code: 0, stdout: Buffer.from(args[2]!.endsWith(".html") ? "<p>hi</p>" : "abc"), stderr: "" };
    },
    ...over,
  };
  return { calls, deps, handlers: attachmentHandlers(deps) };
}

test("路径：只收两种写法，含 ..、反斜杠、NUL、开头斜杠的拒", () => {
  const rows: Array<[string, boolean]> = [
    ["assets/steps/s/a.png", true],
    ["draft:requirements/r/flow.html", true],
    ["assets/steps/s/a..png", false],
    ["assets/steps/../a.png", false],
    ["/assets/steps/s/a.png", false],
    ["assets/steps/s/a\\b.png", false],
    ["assets/steps/s/a\0.png", false],
    ["assets/steps/s/a.zip", false],
    ["requirements/r.md", false],
  ];
  for (const [path, ok] of rows) assert.equal(safePath(path), ok, path);
});

describe("查状态", () => {
  test("一次 pg 查全部，去重；在的带元数据，草稿不在回仅原设备可见，正式附件不在回 missing", async () => {
    const { calls, handlers } = fake();
    const out = await handlers.status({ project: "p", paths: ["assets/steps/s/a.png", "draft:steps/s/b.png", "assets/steps/s/c.png", "assets/steps/s/a.png"] });
    assert.deepEqual(calls, [["attach", "show", "assets/steps/s/a.png", "draft:steps/s/b.png", "assets/steps/s/c.png", "--json", "--config", "/plans/p/config.json"]]);
    assert.equal(out.error, null);
    assert.deepEqual(out.items.map((item) => [item.status, item.attachment?.digest ?? null]), [["ok", "d1"], ["unavailable-local-draft", null], ["missing", null]]);
  });

  const refused: Array<[string, Parameters<ReturnType<typeof attachmentHandlers>["status"]>[0], string, Partial<AttachmentDeps>?]> = [
    ["不合规的路径不交给 pg", { project: "p", paths: ["assets/steps/s/a.png", "../x.png"] }, "attachment-bad-path"],
    ["本机没有的项目", { project: "q", paths: ["assets/steps/s/a.png"] }, "project-not-local"],
    ["pg 报错带原话", { project: "p", paths: ["assets/steps/s/a.png"] }, "pg-failed", { run: async () => ({ code: 2, stdout: "", stderr: "bad" }) }],
    ["pg 的输出认不出", { project: "p", paths: ["assets/steps/s/a.png"] }, "pg-bad-output", { run: async () => ({ code: 0, stdout: "nope", stderr: "" }) }],
  ];
  for (const [name, input, code, over] of refused) {
    test(name, async () => {
      const { calls, handlers } = fake(over);
      const out = await handlers.status(input);
      assert.deepEqual([out.items, out.error?.code], [[], code]);
      if (code === "attachment-bad-path" || code === "project-not-local") assert.deepEqual(calls, []);
    });
  }
});

describe("取字节、取文字", () => {
  test("取字节：任务照 --out - 调 pg 回票，凭票取回整个 Uint8Array，只能取一次，过期的取不到", async () => {
    let clock = 0;
    const calls: string[][] = [];
    const handlers = attachmentHandlers({ ...fake().deps, bytes: async (args) => (calls.push(args), { code: 0, stdout: Buffer.from("abc"), stderr: "" }) }, () => clock);
    const { ticket, size } = await handlers.fetch({ project: "p", path: "assets/steps/s/a.png" });
    assert.deepEqual(calls, [["attach", "show", "assets/steps/s/a.png", "--out", "-", "--config", "/plans/p/config.json"]]);
    const bytes = handlers.bytes({ ticket });
    assert.deepEqual([bytes instanceof Uint8Array, Buffer.from(bytes).toString(), size], [true, "abc", 3]);
    assert.throws(() => handlers.bytes({ ticket }), /expired/);
    const late = await handlers.fetch({ project: "p", path: "assets/steps/s/a.png" });
    clock = 60_000;
    assert.throws(() => handlers.bytes(late), /expired/);
  });

  test("交互小样开头注入策略（原样照抄定案），base64 给原生端，pg 失败、路径不合规都抛", async () => {
    const { handlers } = fake();
    assert.equal(
      FRAME_HEAD,
      `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-src 'none'; object-src 'none'">`,
    );
    assert.deepEqual(await handlers.text({ project: "p", path: "assets/steps/s/m.html", as: "frame" }), { text: `${FRAME_HEAD}<p>hi</p>`, truncated: false });
    assert.deepEqual(await handlers.text({ project: "p", path: "assets/steps/s/a.png", as: "base64" }), { text: "YWJj", truncated: false });
    // raw：手机应用 HtmlFrame 用的原文，小样、SVG 才给，不注入
    assert.deepEqual(await handlers.text({ project: "p", path: "draft:steps/s/m.html", as: "raw" }), { text: "<p>hi</p>", truncated: false });
    assert.deepEqual(await handlers.text({ project: "p", path: "assets/steps/s/v.svg", as: "raw" }), { text: "abc", truncated: false });
    await assert.rejects(handlers.text({ project: "p", path: "assets/steps/s/a.png", as: "raw" }), /attachment-bad-path/);
    await assert.rejects(handlers.text({ project: "p", path: "assets/steps/s/a.png", as: "frame" }), /attachment-bad-path/);
    await assert.rejects(handlers.fetch({ project: "p", path: "assets/steps/s/gone.png" }), /Attachment not found/);
    await assert.rejects(handlers.fetch({ project: "p", path: "assets/x.png" }), /attachment-bad-path/);
  });

  test("文本超过上限退到字的边界截断", () => {
    const short = plainText(Buffer.from("短"));
    assert.deepEqual(short, { text: "短", truncated: false });
    const long = plainText(Buffer.from(`${"a".repeat(TEXT_LIMIT - 1)}字后面`));
    assert.deepEqual([long.text.length, long.text.endsWith("a"), long.truncated], [TEXT_LIMIT - 1, true, true]);
  });
});

test("派活开场白：步或所属需求带附件时提示 --step，需求带附件时澄清、细化提示 --req，别的不加", () => {
  const file = { ...META, path: "assets/steps/s/a.png" };
  const plain = full({ requirements: [req("r", [step("s", "ready")])] });
  const stepHas = full({ requirements: [req("r", [step("s", "ready", { attachments: [file] })])] });
  const reqHas = full({ requirements: [{ ...req("r", [step("s", "ready")]), attachments: [{ ...file, owner_kind: "req", owner: "r" }] }] });
  const rows: Array<[string, Parameters<typeof attachmentHint>[0], ReturnType<typeof full>, string | null]> = [
    ["开工，步有", "start", stepHas, "pg attach list --step s"],
    ["接手，需求有", "resume", reqHas, "pg attach list --step s"],
    ["细化某一步，需求有", "detail", reqHas, "pg attach list --step s"],
    ["澄清，需求有", "clarify", reqHas, "pg attach list --req r"],
    ["澄清，只有步有", "clarify", stepHas, null],
    ["开工，都没有", "start", plain, null],
    ["上线不加", "deploy", reqHas, null],
  ];
  for (const [name, kind, detail, expected] of rows) {
    const target = { step: kind === "clarify" || kind === "deploy" ? null : "s", req: "r", lang: "zh" as const };
    const hint = attachmentHint(kind, target, detail);
    assert.equal(expected ? hint.includes(`\`${expected}\``) && hint.includes("pg attach show") : hint === "", true, name);
  }
});

describe("只读副本", () => {
  async function setup(over: Partial<AttachmentDeps> = {}, size = 3) {
    const root = join(await mkdtemp(join(tmpdir(), "pg-attach-cache-")), "attachment-preview");
    let clock = 1_000_000_000_000;
    const cache = attachmentCache({ root, now: () => clock, max: 10 });
    const base = fake(over);
    const run: AttachmentDeps["run"] = async (args) => {
      const out = await base.deps.run(args);
      return { ...out, stdout: out.stdout.replace(/"size":3/g, `"size":${size}`) };
    };
    const handlers = attachmentHandlers({ ...base.deps, run }, () => clock, cache);
    return { root, cache, calls: base.calls, handlers, tick: (ms: number) => (clock += ms), now: () => clock };
  }
  const mode = async (path: string) => (await stat(path)).mode & 0o777;

  test("落点：<根>/<键>/<原文件名>，规范写法、目录 0555、文件 0444；同一附件路径不变、不再取字节，大小不符重写", async (t) => {
    const { root, calls, handlers } = await setup();
    t.after(() => rm(join(root, ".."), { recursive: true, force: true }).catch(() => undefined));
    const first = await handlers.materialize({ project: "p", path: "draft:steps/s/a.png" });
    const dir = join(first.path!, "..");
    assert.deepEqual(
      [dirname(dir) === await realpath(root), basename(first.path!) === "a.png", process.platform === "win32" ? (await mode(dir)) & 0o200 : await mode(dir), (await mode(first.path!)) & 0o222, await readFile(first.path!, "utf8")],
      [true, true, process.platform === "win32" ? 0o200 : 0o555, 0, "abc"],
    );
    // Windows leaves the directory writable (attachment-cache.ts), so check the read-only file there instead.
    await assert.rejects(writeFile(process.platform === "win32" ? first.path! : join(dir, "other.txt"), "x"));
    const fetched = calls.filter((args) => args.includes("--out")).length;
    assert.equal((await handlers.materialize({ project: "p", path: "draft:steps/s/a.png" })).path, first.path);
    assert.equal(calls.filter((args) => args.includes("--out")).length, fetched);
    // 状态里的大小和落盘的不符（附件换了内容、副本被改过）：删掉重写，路径不变
    const again = await setup(undefined, 4);
    t.after(() => rm(join(again.root, ".."), { recursive: true, force: true }).catch(() => undefined));
    const before = await again.handlers.materialize({ project: "p", path: "assets/steps/s/a.png" });
    assert.equal((await stat(before.path!)).size, 3);
    assert.equal((await again.handlers.materialize({ project: "p", path: "assets/steps/s/a.png" })).path, before.path);
    assert.equal(again.calls.filter((args) => args.includes("--out")).length, 2);
  });

  test("HTML 编码后超过文件标签能显示的大小回 null、不落盘；附件不在、路径不合规照常报错", async (t) => {
    const big = "字".repeat(Math.ceil(TAB_HTML_MAX / 9) + 1);
    const { root, handlers } = await setup({ bytes: async () => ({ code: 0, stdout: Buffer.from(big), stderr: "" }), run: async (args) => ({ code: 0, stdout: JSON.stringify([{ path: args[2], found: true, ...META, name: "m.html" }]), stderr: "" }) });
    t.after(() => rm(join(root, ".."), { recursive: true, force: true }).catch(() => undefined));
    assert.deepEqual(await handlers.materialize({ project: "p", path: "assets/steps/s/m.html" }), { path: null });
    assert.deepEqual((await readdir(root)).filter((name) => !name.startsWith(".")), []);
    const plain = await setup();
    t.after(() => rm(join(plain.root, ".."), { recursive: true, force: true }).catch(() => undefined));
    await assert.rejects(plain.handlers.materialize({ project: "p", path: "draft:steps/s/c.png" }), /unavailable-local-draft/);
    await assert.rejects(plain.handlers.materialize({ project: "p", path: "assets/steps/../a.png" }), /attachment-bad-path/);
    await assert.rejects(plain.handlers.materialize({ project: "q", path: "assets/steps/s/a.png" }), /project-not-local/);
  });

  test("文件名：取末段，空的、.、..、带斜杠、反斜杠、NUL 的拒", () => {
    const rows: Array<[string, string | null]> = [
      ["draft:steps/s/a.png", "a.png"], ["assets/steps/s/", null], ["assets/steps/s/.", null], ["assets/steps/s/..", null],
      ["assets/steps/s/a\\b.png", null], ["assets/steps/s/a\0.png", null],
    ];
    for (const [path, name] of rows) assert.equal(cacheName(path), name, path);
  });

  test("淘汰：10 分钟最多一次；删 30 天没用的、丢下的临时目录，总量超了从最久没用的删，24 小时内用过的不删", async (t) => {
    const { root, cache, tick, now } = await setup();
    t.after(() => rm(join(root, ".."), { recursive: true, force: true }).catch(() => undefined));
    const put = async (key: string, bytes: number, age: number) => {
      const path = await cache.store(key, "f.txt", Buffer.alloc(bytes));
      const at = new Date(now() - age);
      await utimes(join(path, ".."), at, at);
    };
    await put("old", 1, UNUSED_MS + 1);
    await put("a", 4, 3 * RECENT_MS);
    await put("b", 4, 2 * RECENT_MS);
    await put("c", 4, RECENT_MS - 1);
    await mkdir(join(root, ".tmp-left"));
    await utimes(join(root, ".tmp-left"), new Date(now() - TMP_STALE_MS - 1), new Date(now() - TMP_STALE_MS - 1));
    await cache.sweep();
    assert.deepEqual((await readdir(root)).sort(), ["b", "c"]);
    await put("d", 4, RECENT_MS + 1);
    await cache.sweep();
    assert.deepEqual((await readdir(root)).sort(), ["b", "c", "d"]);
    tick(SWEEP_EVERY_MS);
    await cache.sweep();
    assert.deepEqual((await readdir(root)).sort(), ["c", "d"]);
    // 复用记作刚用过
    assert.ok(await cache.lookup("d", "f.txt", 4));
    assert.ok(Math.abs((await stat(join(root, "d"))).mtimeMs - now()) < 1000);
  });
});

test("Windows 缓存能发布只读副本、替换损坏副本和淘汰旧只读条目", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "pg-win-cache-"));
  let now = Date.now();
  const cache = attachmentCache({ root, now: () => now, platform: "win32" });
  t.after(() => rm(root, { recursive: true, force: true }));
  const file = await cache.store("sample", "a.txt", Buffer.from("data"));
  assert.equal((await stat(file)).mode & 0o222, 0);
  assert.equal(await cache.lookup("sample", "a.txt", 9), null);
  const replacement = await cache.store("sample", "a.txt", Buffer.from("new"));
  assert.equal(await readFile(replacement, "utf8"), "new");
  // Older versions left both the directory and the file read-only.
  await chmod(dirname(replacement), 0o555);
  now += UNUSED_MS + 60_000;
  await cache.sweep();
  assert.deepEqual(await readdir(root), []);
});
