// 附件在看板上怎么摆、怎么预览（shared/attachments.ts 的纯函数）、客户端按 digest 的缓存（client/attachments-store.ts createPreviewCache）、
// 网页端的沙盒帧和图的宽高（client/web.ts）。不起子进程、不等真计时。
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { drawsInline, galleryOf, NATIVE_AUTO_MAX, previewMode, sizeTotal, splitVisual } from "../shared/attachments.ts";
import { createPreviewCache, type Loaded } from "../client/attachments-store.ts";
import { FRAME_SANDBOX, loadedSize, sandboxFrame } from "../client/web.ts";

const at = (name: string, size = 10) => ({ path: `assets/steps/s/${name}`, size });

test("每类在网页端、手机应用里点开怎么预览，卡片上画不画图", () => {
  const rows: Array<[string, number, string, string, boolean, boolean]> = [
    ["a.png", 10, "image", "image", true, true],
    ["big.jpg", NATIVE_AUTO_MAX + 1, "image", "image", true, false],
    ["c.svg", 10, "image", "fallback", true, false],
    ["flow.html", 10, "frame", "fallback", false, false],
    ["spec.pdf", 10, "pdf", "fallback", false, false],
    ["notes.md", 10, "text", "text", false, false],
  ];
  for (const [name, size, web, native, webInline, nativeInline] of rows) {
    const item = at(name, size);
    assert.deepEqual(
      [previewMode(item.path, true), previewMode(item.path, false), drawsInline(item, true), drawsInline(item, false)],
      [web, native, webInline, nativeInline],
      name,
    );
  }
});

test("图集、网格和文件行、合计大小", () => {
  const list = [at("a.png"), at("flow.html"), at("c.svg"), at("spec.pdf"), at("a.png")];
  assert.deepEqual(galleryOf(list, true).map((item) => item.path.slice(15)), ["a.png", "c.svg"]);
  assert.deepEqual(galleryOf(list, false).map((item) => item.path.slice(15)), ["a.png"]);
  const { tiles, rows } = splitVisual(list);
  assert.deepEqual([tiles.length, rows.map((item) => item.path.slice(15))], [4, ["spec.pdf"]]);
  assert.equal(sizeTotal(list), 50);
});

describe("按 digest 的缓存", () => {
  const value = (v: string, size: number): Loaded => ({ value: v, size, truncated: false });

  test("同一键同时只取一次，取到后再要直接给", async () => {
    const cache = createPreviewCache(100);
    let calls = 0;
    const fetch = async () => (calls++, value("blob:a", 10));
    const [one, two] = await Promise.all([cache.load("url:a", fetch), cache.load("url:a", fetch)]);
    assert.deepEqual([one.value, two.value, calls], ["blob:a", "blob:a", 1]);
    assert.equal((await cache.load("url:a", fetch)).value, "blob:a");
    assert.equal(calls, 1);
  });

  test("超过上限丢最早、没人拿着的，丢时交出去收回；拿着的不丢，放手后再丢", async () => {
    const dropped: string[] = [];
    const cache = createPreviewCache(25, (v) => dropped.push(v));
    const release = cache.hold("url:a");
    await cache.load("url:a", async () => value("blob:a", 10));
    await cache.load("url:b", async () => value("blob:b", 10));
    cache.get("url:a");
    await cache.load("url:c", async () => value("blob:c", 10));
    assert.deepEqual([dropped, cache.total()], [["blob:b"], 20]);
    await cache.load("url:d", async () => value("blob:d", 10));
    assert.deepEqual(dropped, ["blob:b", "blob:c"]);
    release();
    release();
    await cache.load("url:e", async () => value("blob:e", 10));
    assert.deepEqual([dropped, cache.total()], [["blob:b", "blob:c", "blob:a"], 20]);
  });

  test("取失败的不留，下次重取", async () => {
    const cache = createPreviewCache(100);
    await assert.rejects(cache.load("plain:x", async () => { throw new Error("gone"); }), /gone/);
    assert.equal((await cache.load("plain:x", async () => value("ok", 2))).value, "ok");
  });

  test("同时在取的不超过上限，多的排队；失败的也让出空位", async () => {
    const cache = createPreviewCache(100, () => {}, 2);
    const started: string[] = [];
    const finish = new Map<string, (ok: boolean) => void>();
    const fetch = (key: string) => () =>
      new Promise<Loaded>((resolve, reject) => {
        started.push(key);
        finish.set(key, (ok) => (ok ? resolve(value(key, 1)) : reject(new Error("gone"))));
      });
    // 等已排上的回调都走完再看（不按时间等）
    const drain = () => new Promise((resolve) => setImmediate(resolve));
    const all = ["a", "b", "c", "d", "e"].map((key) => cache.load(`url:${key}`, fetch(key)).then(() => true, () => false));
    await drain();
    assert.deepEqual(started, ["a", "b"]);
    finish.get("a")!(false);
    await drain();
    assert.deepEqual(started, ["a", "b", "c"]);
    for (const key of ["b", "c", "d", "e"]) {
      finish.get(key)!(true);
      await drain();
    }
    assert.deepEqual([await Promise.all(all), started], [[false, true, true, true, true], ["a", "b", "c", "d", "e"]]);
  });
});

test("交互小样的帧只给 allow-scripts、不带同源，内容原样放进 srcDoc；图的宽高先看 source、再看节点", () => {
  const frame = sandboxFrame("<p>hi</p>", "flow.html", "paper") as { type: string; props: Record<string, unknown> };
  assert.deepEqual(
    [frame.type, frame.props.sandbox, frame.props.srcDoc, frame.props.referrerPolicy, FRAME_SANDBOX.includes("same-origin")],
    ["iframe", "allow-scripts", "<p>hi</p>", "no-referrer", false],
  );
  assert.deepEqual(loadedSize({ nativeEvent: { source: { width: 400, height: 200 } } }), { width: 400, height: 200 });
  assert.deepEqual(loadedSize({ nativeEvent: {}, target: { naturalWidth: 30, naturalHeight: 10 } }), { width: 30, height: 10 });
  assert.equal(loadedSize({ nativeEvent: { source: { width: 0, height: 0 } } }), null);
});
