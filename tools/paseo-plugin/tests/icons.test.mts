// 项目小图标：首字色块的取色和首字、各类型在各平台怎么画（shared/icons.ts）；
// 照 Paseo 的规则找图、图标指纹、自定义图标的路径、对上 Paseo 的项目、指纹对不上退色块（server/icons.ts）。
// 找图用临时目录，Paseo 的项目列表是假的。跑法：npm test。
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, test } from "node:test";
import { ICON_COLORS, iconColor, iconDrawing, iconLetter, iconRadius, letterSize, viewKey } from "../shared/icons.ts";
import {
  clearIconCache,
  customIconPath,
  findIconFile,
  fingerprint,
  type GovernedIcon,
  iconBytes,
  type IconDeps,
  listIcons,
  type PaseoIconProject,
  parseRevision,
  readAutoIcon,
  readCustomIcon,
} from "../server/icons.ts";

const base = mkdtempSync(join(tmpdir(), "pg-icons-"));
after(() => rmSync(base, { recursive: true, force: true }));
let seq = 0;

/** 一个临时项目根，files：相对路径 → 内容。 */
function tree(files: Record<string, string | Buffer>): string {
  const root = join(base, `p${(seq += 1)}`);
  mkdirSync(root, { recursive: true });
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), body);
  }
  return root;
}

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16"/></svg>';

function u32be(n: number): Buffer {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
}

/** 只有文件头和 IHDR 的 PNG：够认类型、量宽高。 */
function png(width: number, height: number): Buffer {
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    u32be(13),
    Buffer.from("IHDR"),
    u32be(width),
    u32be(height),
    Buffer.alloc(9),
  ]);
}

/** 一个 ICO，帧是给的几个 PNG（[宽, 数据]）。 */
function ico(frames: [number, Buffer][]): Buffer {
  const head = Buffer.alloc(6);
  head.writeUInt16LE(0, 0);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(frames.length, 4);
  let offset = 6 + frames.length * 16;
  const entries = frames.map(([width, data]) => {
    const e = Buffer.alloc(16);
    e[0] = width;
    e.writeUInt32LE(data.length, 8);
    e.writeUInt32LE(offset, 12);
    offset += data.length;
    return e;
  });
  return Buffer.concat([head, ...entries, ...frames.map(([, data]) => data)]);
}

describe("首字色块", () => {
  test("底色：t = 31t + 字符码（无符号 32 位），取 t % 10", () => {
    // "abc"：97 → 31×97+98=3105 → 31×3105+99=96354，余 4
    assert.equal(iconColor("abc"), ICON_COLORS[4]);
    assert.equal(iconColor(""), ICON_COLORS[0]);
    // 长键会溢出 32 位，照无符号截断算
    let t = 0;
    const key = "remote:git.example.test/team/a-very-long-project-name";
    for (const ch of key) t = (31 * t + ch.charCodeAt(0)) >>> 0;
    assert.equal(iconColor(key), ICON_COLORS[t % 10]);
  });

  test("首字：按「/」取最后一段的第一个字转大写，空的画「?」", () => {
    assert.equal(iconLetter("team/marigold"), "M");
    assert.equal(iconLetter("项目管理"), "项");
    assert.equal(iconLetter("foo/"), "?");
    assert.equal(iconLetter(""), "?");
  });

  test("视图键：项目键唯一用它，不然 [主机 id, 项目 id]；圆角四分之一、字号同比例", () => {
    assert.equal(viewKey("remote:h/a", "host", "pid"), "remote:h/a");
    assert.equal(viewKey(null, "host", "pid"), '["host","pid"]');
    assert.equal(iconRadius(30), 8);
    assert.equal(iconRadius(16), 4);
    assert.equal(letterSize(16), 10);
    assert.equal(letterSize(30), 18);
  });
});

describe("各类型在各平台怎么画", () => {
  test("网页端一律图片；没有图画色块", () => {
    for (const mime of ["image/png", "image/svg+xml", "image/x-icon", "image/webp"]) assert.equal(iconDrawing(mime, false, "web"), "image");
    assert.equal(iconDrawing(null, false, "web"), "letter");
  });

  test("原生端：SVG 过了检查走 Icon、没过退色块，ICO 退色块，其余图片", () => {
    for (const platform of ["ios", "android"]) {
      assert.equal(iconDrawing("image/svg+xml", true, platform), "svg");
      assert.equal(iconDrawing("image/svg+xml", false, platform), "letter");
      assert.equal(iconDrawing("image/x-icon", false, platform), "letter");
      assert.equal(iconDrawing("image/png", false, platform), "image");
      assert.equal(iconDrawing(null, true, platform), "letter");
    }
  });
});

describe("照 Paseo 的规则找图", () => {
  test("找到哪个：资源目录先于项目根、同一目录里按文件名先后；资源目录往下 2 层，再深的不找，跳过 node_modules 这类目录；多包仓库 packages/*、apps/* 每个包先资源目录再包根，先于项目根；通配的文件名", async () => {
    const cases: [Record<string, string | Buffer>, string | null][] = [
      [{ "favicon.ico": "x", "public/logo.svg": SVG, "public/favicon.png": png(16, 16) }, "public/favicon.png"],
      [{ "assets/a/b/icon.svg": SVG, "favicon.svg": SVG }, "assets/a/b/icon.svg"],
      [{ "assets/a/b/c/icon.svg": SVG, "logo.svg": SVG }, "logo.svg"],
      [{ "public/node_modules/favicon.svg": SVG }, null],
      [{ "packages/web/public/favicon.svg": SVG, "apps/site/icon.png": png(8, 8), "favicon.svg": SVG }, "packages/web/public/favicon.svg"],
      [{ "apps/site/icon.png": png(8, 8), "favicon.svg": SVG }, "apps/site/icon.png"],
      [{ "static/apple-touch-icon-180x180.png": png(180, 180) }, "static/apple-touch-icon-180x180.png"],
    ];
    for (const [files, want] of cases) {
      const root = tree(files);
      assert.equal(await findIconFile(root), want === null ? null : join(root, want), want ?? "null");
    }
  });

  test("先找到的不合格（不是正方形、超 32KB）就算没有，不往下找", async () => {
    assert.equal(await readAutoIcon(tree({ "favicon.png": png(32, 16), "logo.svg": SVG })), null);
    assert.equal(await readAutoIcon(tree({ "favicon.svg": `${SVG}${" ".repeat(33 * 1024)}` })), null);
  });

  test("类型先看文件头：改了扩展名的 PNG 照 PNG；ICO 里有 PNG 帧取最大一帧", async () => {
    const renamed = await readAutoIcon(tree({ "favicon.ico": png(16, 16) }));
    assert.equal(renamed?.mime, "image/png");
    const big = png(64, 64);
    const framed = await readAutoIcon(tree({ "favicon.ico": ico([[16, png(16, 16)], [64, big]]) }));
    assert.deepEqual(framed, { mime: "image/png", base64: big.toString("base64") });
    const svg = await readAutoIcon(tree({ "favicon.svg": SVG }));
    assert.deepEqual(svg, { mime: "image/svg+xml", base64: Buffer.from(SVG).toString("base64") });
  });
});

describe("指纹和自定义图标", () => {
  test("指纹是 sha256(类型 + \\0 + base64) 的十六进制", () => {
    const want = createHash("sha256").update("image/png\0QUJD").digest("hex");
    assert.equal(fingerprint("image/png", "QUJD"), want);
  });

  test("指纹拆成哪一类：两种 none 和认不出的给 null", () => {
    assert.deepEqual(parseRevision("custom:abc123"), { kind: "custom", hash: "abc123" });
    assert.deepEqual(parseRevision("automatic:0f"), { kind: "automatic", hash: "0f" });
    assert.equal(parseRevision("automatic:none:v1"), null);
    assert.equal(parseRevision("custom:none:7"), null);
    assert.equal(parseRevision(null), null);
  });

  test("自定义图标在 <PASEO_HOME>/projects/icons/<sha256(项目 id)>.bin，类型看文件头", async () => {
    const home = join(base, "home-custom");
    const path = customIconPath(home, "proj-1");
    assert.equal(path, join(home, "projects", "icons", `${createHash("sha256").update("proj-1").digest("hex")}.bin`));
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, png(8, 8));
    assert.equal((await readCustomIcon(home, "proj-1"))?.mime, "image/png");
    assert.equal(await readCustomIcon(home, "nope"), null);
  });
});

describe("清单：对上 Paseo 的项目、指纹自检", () => {
  const home = join(base, "home-list");
  const custom = png(8, 8);
  mkdirSync(dirname(customIconPath(home, "c1")), { recursive: true });
  writeFileSync(customIconPath(home, "c1"), custom);
  const autoRoot = tree({ "favicon.svg": SVG });
  const goodCustom = `custom:${fingerprint("image/png", custom.toString("base64"))}`;
  const goodAuto = `automatic:${fingerprint("image/svg+xml", Buffer.from(SVG).toString("base64"))}`;

  function deps(paseo: PaseoIconProject[], governed: GovernedIcon[], logs: string[] = []): IconDeps {
    return {
      list: async () => paseo,
      governed: async () => governed,
      realpath: async (path) => path,
      home: () => home,
      log: (line) => logs.push(line),
    };
  }
  const gov = (id: string, key: string | null, paths: string[] = [], keys: string[] = key ? [key] : []): GovernedIcon => ({
    id,
    name: `项目${id}`,
    key,
    keys,
    paths,
  });
  const paseo = (projectId: string, over: Partial<PaseoIconProject>): PaseoIconProject => ({
    projectId,
    projectDisplayName: projectId,
    projectRootPath: `/nowhere/${projectId}`,
    ...over,
  });

  test("自定义、自动发现的指纹对上就给类型；SVG 过了检查原生端能画", async () => {
    clearIconCache();
    const icons = await listIcons(
      deps(
        [
          paseo("c1", { projectKey: "remote:h/c", projectIconRevision: goodCustom, projectCustomName: "改过的名字" }),
          paseo("a1", { projectKey: "remote:h/a", projectIconRevision: goodAuto, projectRootPath: autoRoot }),
        ],
        [gov("C", "remote:h/c"), gov("A", "remote:h/a")],
      ),
    );
    assert.deepEqual(icons[0], {
      project: "C",
      revision: goodCustom,
      mime: "image/png",
      svgOk: false,
      colorKey: "remote:h/c",
      projectId: "c1",
      name: "改过的名字",
    });
    assert.equal(icons[1]?.mime, "image/svg+xml");
    assert.equal(icons[1]?.svgOk, true);
  });

  test("指纹对不上记一行日志、画色块；两种 none 画色块不记日志", async () => {
    clearIconCache();
    const logs: string[] = [];
    const icons = await listIcons(
      deps(
        [
          paseo("c1", { projectKey: "k1", projectIconRevision: "custom:deadbeef" }),
          paseo("n1", { projectKey: "k2", projectIconRevision: "automatic:none:v1" }),
        ],
        [gov("C", "k1"), gov("N", "k2")],
        logs,
      ),
    );
    assert.deepEqual(icons.map((i) => i.mime), [null, null]);
    assert.equal(logs.length, 1);
    assert.match(logs[0]!, /different fingerprint/);
  });

  test("对法：项目键、子目录项目去掉 #subdir:、子仓库的键、真实路径；对不上用已接入的项目的名字和键取色", async () => {
    clearIconCache();
    const icons = await listIcons(
      deps(
        [
          paseo("sub", { projectKey: "remote:h/s#subdir:web" }),
          paseo("alias", { projectKey: "remote:h/child" }),
          paseo("path", { projectKey: "local:x", projectRootPath: "/code/p" }),
        ],
        [
          gov("S", "remote:h/s"),
          gov("A", "remote:h/main", [], ["remote:h/main", "remote:h/child"]),
          gov("P", "remote:h/p", ["/code/p"]),
          gov("U", "remote:h/u"),
        ],
      ),
    );
    assert.deepEqual(icons.map((i) => i.projectId), ["sub", "alias", "path", null]);
    assert.deepEqual(icons[3], { project: "U", revision: null, mime: null, svgOk: false, colorKey: "remote:h/u", projectId: null, name: "项目U" });
  });

  test("项目键在这台主机上不唯一：取色键给 null（客户端用 [主机 id, 项目 id]）", async () => {
    clearIconCache();
    const icons = await listIcons(
      deps([paseo("one", { projectKey: "dup" }), paseo("two", { projectKey: "dup" })], [gov("D", "dup")]),
    );
    assert.equal(icons[0]?.colorKey, null);
    assert.equal(icons[0]?.projectId, "one");
  });

  test("取字节：指纹已经变了给 null，对上给图", async () => {
    clearIconCache();
    const d = deps([paseo("c1", { projectKey: "k", projectIconRevision: goodCustom })], [gov("C", "k")]);
    assert.equal((await iconBytes(d, "C", goodCustom))?.base64, custom.toString("base64"));
    assert.equal(await iconBytes(d, "C", "custom:old"), null);
    assert.equal(await iconBytes(d, "nobody", goodCustom), null);
  });
});
