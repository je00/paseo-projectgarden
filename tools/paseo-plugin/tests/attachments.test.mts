// 附件的共用规则（shared/attachments.ts）：路径和引用照 pgtool 的同一份样例 spec/fixtures/attachments.json，切段混排、类型和大小写法表驱动。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import {
  attachmentSchema, bodyLinks, CARD_NATIVE_BYTES, CARD_NATIVE_IMAGE_MAX, CARD_TEXT_MAX, CARD_WEB_IMAGE_MAX, cardInline, cardPreview, fileTabWorkspace,
  FIT, fitSize, formatSize, imageFrame, isMarkdown, lightboxGallery, opensLightbox, panZoom, scaleZoom, swipeStep, ZOOM_MAX, parseAttachmentPath, plainLabel, previewKind, previewMode, splitBody, svgShell, typeLabel,
} from "../shared/attachments.ts";

const spec = JSON.parse(readFileSync(new URL("../../../spec/fixtures/attachments.json", import.meta.url), "utf8")) as {
  paths: Array<{ path: string; expect: [string, string, string] | null }>;
  markdown: Array<{ input: string; refs: string[] }>;
};

describe("和 pgtool 同一份样例", () => {
  test("路径：认得出归属、短名、文件名，不合规的是 null", () => {
    for (const { path, expect } of spec.paths) {
      const parsed = parseAttachmentPath(path);
      assert.deepEqual(parsed && [parsed.ownerKind, parsed.owner, parsed.name], expect, path);
    }
    assert.deepEqual(parseAttachmentPath("draft:steps/account/a.png"), { draft: true, ownerKind: "step", owner: "account", name: "a.png", ext: ".png" });
    for (const bad of ["/assets/steps/a/b.png", "assets\\steps\\a\\b.png", "draft:../a/b.png", "draft:steps/a/b\0.png", "assets/ideas/a/b.png"]) {
      assert.equal(parseAttachmentPath(bad), null, bad);
    }
  });

  test("引用：围栏、行内代码、转义、相对和外链都不算，已清理占位单列", () => {
    for (const { input, refs } of spec.markdown) {
      assert.deepEqual(bodyLinks(input).filter((link) => link.kind !== "removed").map((link) => link.path), refs, input);
    }
    const [removed] = bodyLinks('[Cleaned](#attachment-removed "assets/steps/account/old.gif")');
    assert.deepEqual(removed && [removed.kind, removed.label, removed.path], ["removed", "Cleaned", "assets/steps/account/old.gif"]);
  });
});

describe("切段混排", () => {
  const cases: Array<{ name: string; input: string; parts: Array<[string, string[]]> }> = [
    { name: "没有引用整段原样", input: "# A\n\ntext", parts: [["# A\n\ntext", []]] },
    {
      name: "图片拿掉、卡片跟在块后，前后不带引用的块并进相邻段",
      input: "intro\n\nsee:\n![Shot](assets/steps/s/a.png)\n\nafter\n\nmore",
      parts: [["intro\n\nsee:\n\n", ["image:assets/steps/s/a.png:Shot"]], ["\nafter\n\nmore", []]],
    },
    {
      name: "链接留加粗的字，占位留原字，按出现先后出卡",
      input: "A [Flow](<assets/requirements/r/flow.html> \"t\") and [Old](#attachment-removed \"assets/steps/s/old.png\").",
      parts: [["A **Flow** and Old.", ["link:assets/requirements/r/flow.html:Flow", "removed:assets/steps/s/old.png:Old"]]],
    },
    {
      name: "像文件名、路径的字写成行内代码（Paseo 会把正文里的这种字连成打不开的链接）",
      input: "see [poll.json](assets/steps/s/poll.json) and [a/b](#attachment-removed \"assets/steps/s/b.png\")",
      parts: [["see `poll.json` and `a/b`", ["link:assets/steps/s/poll.json:poll.json", "removed:assets/steps/s/b.png:a/b"]]],
    },
    {
      name: "列表项的续段算同一块，卡片排在续段后面",
      input: "- item [Spec](assets/steps/s/spec.pdf)\n\n  continued\n\nnext",
      parts: [["- item **Spec**\n\n  continued\n", ["link:assets/steps/s/spec.pdf:Spec"]], ["\nnext", []]],
    },
    {
      name: "只有一张图的块不留空段，围栏里的不算",
      input: "![](assets/steps/s/a.png)\n\n```\n![](assets/steps/s/b.png)\n```",
      parts: [["", ["image:assets/steps/s/a.png:"]], ["\n```\n![](assets/steps/s/b.png)\n```", []]],
    },
  ];
  for (const { name, input, parts } of cases) {
    test(name, () => {
      assert.deepEqual(
        splitBody(input).map((part) => [part.markdown, part.cards.map((card) => `${card.kind}:${card.path}:${card.label}`)]),
        parts,
      );
    });
  }
});

test("类型、标签、大小和卡片标题", () => {
  const rows: Array<[string, string, string]> = [
    ["assets/steps/s/a.PNG.png", "bitmap", "PNG"],
    ["assets/steps/s/b.jpeg", "bitmap", "JPEG"],
    ["assets/steps/s/c.svg", "svg", "SVG"],
    ["draft:steps/s/d.html", "mockup", "HTML"],
    ["assets/steps/s/e.pdf", "pdf", "PDF"],
    ["assets/steps/s/f.json", "text", "JSON"],
  ];
  for (const [path, kind, label] of rows) assert.deepEqual([previewKind(path), typeLabel(path)], [kind, label], path);
  assert.deepEqual([0, 812, 1024, 48 * 1024 + 100, 1.4 * 1024 * 1024].map(formatSize), ["0 B", "812 B", "1 KB", "48 KB", "1.4 MB"]);
  assert.equal(plainLabel(" `readme` **v2** "), "readme v2");
  const parsed = attachmentSchema.parse({ path: "assets/steps/s/a.mp4", name: "a.mp4", owner_kind: "step", owner: "s", kind: "video", mime: "video/mp4", size: 1, digest: "x" });
  assert.equal(parsed.kind, "file");
});

test("点开怎么预览：网页端照旧；手机应用有 HtmlFrame 时 SVG、小样进帧，PDF 和旧版降级成说明抽屉", () => {
  const rows: Array<[string, [boolean, boolean], string]> = [
    ["a.png", [true, false], "image"], ["a.md", [false, false], "text"], ["a.svg", [true, false], "image"], ["a.html", [true, true], "frame"],
    ["a.pdf", [true, true], "pdf"], ["a.svg", [false, true], "frame"], ["a.html", [false, true], "frame"], ["a.pdf", [false, true], "fallback"],
    ["a.html", [false, false], "fallback"], ["a.svg", [false, false], "fallback"],
  ];
  for (const [name, [web, frame], mode] of rows) assert.equal(previewMode(`draft:steps/s/${name}`, web, frame), mode, `${name} ${web} ${frame}`);
  assert.deepEqual(["a.md", "a.MD", "a.txt", "md"].map(isMarkdown), [true, false, false, false]);
});

test("提问卡卡内直览：网页端位图和 SVG ≤ 5 MiB、手机应用位图 ≤ 1 MiB，文本类 ≤ 64 KiB，HTML、PDF 紧凑条；手机应用每卡位图封顶", () => {
  // [文件, 大小, 网页端, 手机应用, 点开进看图浮窗（网页端、手机应用）]
  const rows: Array<[string, number, string, string, [boolean, boolean]]> = [
    ["a.png", CARD_NATIVE_IMAGE_MAX, "image", "image", [true, true]], ["a.gif", CARD_NATIVE_IMAGE_MAX + 1, "image", "row", [true, true]],
    ["a.jpg", CARD_WEB_IMAGE_MAX, "image", "row", [true, true]], ["a.webp", CARD_WEB_IMAGE_MAX + 1, "row", "row", [true, true]],
    ["a.svg", 10, "image", "row", [true, false]], ["a.svg", CARD_WEB_IMAGE_MAX + 1, "row", "row", [true, false]],
    ["a.md", CARD_TEXT_MAX, "text", "text", [false, false]], ["a.yml", CARD_TEXT_MAX + 1, "row", "row", [false, false]],
    ["a.html", 10, "row", "row", [false, false]], ["a.pdf", 10, "row", "row", [false, false]],
  ];
  for (const [name, size, web, native, lightbox] of rows) {
    const item = { path: `assets/steps/s/${name}`, size };
    assert.deepEqual([cardPreview(item, true), cardPreview(item, false), [opensLightbox(item.path, true), opensLightbox(item.path, false)]], [web, native, lightbox], `${name} ${size}`);
  }
  const mb = 1024 * 1024;
  const list = [
    ...[1, 2, 3, 4, 5].map((i) => ({ path: `assets/steps/s/${i}.png`, size: 10 })),
    { path: "assets/steps/s/t.md", size: 10 }, { path: "assets/steps/s/m.html", size: 10 }, { path: "assets/steps/s/1.png", size: 10 },
  ];
  assert.deepEqual([...cardInline(list, true)], ["1.png", "2.png", "3.png", "4.png", "5.png", "t.md"].map((name) => `assets/steps/s/${name}`));
  assert.deepEqual([...cardInline(list, false)], ["1.png", "2.png", "3.png", "4.png", "t.md"].map((name) => `assets/steps/s/${name}`));
  const heavy = [mb, mb, mb, mb, 10].map((size, i) => ({ path: `assets/steps/s/${i}.png`, size: i === 3 ? CARD_NATIVE_BYTES - 3 * mb + 1 : size }));
  assert.deepEqual([...cardInline(heavy, false)], ["0.png", "1.png", "2.png", "4.png"].map((name) => `assets/steps/s/${name}`));
});

test("卡内清晰图：整行不超自然宽、宽屏竖图两张并排、窄屏单列，SVG 先放大，超出截断高 40 以上才截，卡框最窄 220", () => {
  // [自然宽高, 可用宽, 窄屏, SVG] → [图宽, 图高, 卡框宽, 截断高, 占半行]
  const rows: Array<[[number, number], number, boolean, boolean, [number, number, number, number | null, boolean]]> = [
    [[2880, 1800], 750, false, false, [750, 469, 750, null, false]],
    [[320, 140], 750, false, false, [320, 140, 320, null, false]],
    [[100, 50], 750, false, false, [100, 50, 220, null, false]],
    [[390, 844], 740, false, false, [365, 790, 365, 420, true]],
    [[1170, 2532], 750, false, false, [370, 801, 370, 420, true]],
    [[390, 844], 312, true, false, [312, 675, 312, 360, false]],
    [[390, 844], 400, false, false, [390, 844, 390, 460, false]],
    [[1440, 1800], 750, false, false, [750, 938, 750, 460, false]],
    [[1000, 495], 900, false, false, [900, 446, 900, null, false]],
    [[300, 150], 750, false, true, [640, 320, 640, null, false]],
  ];
  for (const [[width, height], available, compact, svg, expected] of rows) {
    const frame = imageFrame({ width, height }, available, compact, svg);
    assert.deepEqual([frame.width, frame.height, frame.card, frame.clip, frame.half], expected, `${width}×${height} @${available}`);
  }
});

test("开内置文件标签还是插件预览：宿主有工作区布局、取到这张卡所在会话的工作区才开标签", () => {
  const rows: Array<[boolean, string | null | undefined, string | null]> = [
    [true, "ws-1", "ws-1"], [false, "ws-1", null], [true, undefined, null], [true, null, null], [true, "", null],
  ];
  for (const [layout, workspace, expected] of rows) assert.equal(fileTabWorkspace(layout, workspace), expected, `${layout} ${workspace}`);
  const shell = svgShell("<svg viewBox=\"0 0 1 1\"></svg>", "var(--bg)");
  assert.deepEqual([shell.includes("background:var(--bg)"), shell.endsWith("<svg viewBox=\"0 0 1 1\"></svg>"), /<script/i.test(shell)], [true, true, false]);
});

describe("看图浮窗", () => {
  const item = (name: string) => ({ path: `${name.endsWith("!") ? "draft:" : "assets/"}steps/s/${name.replace("!", "")}` });
  const round = ["a.png", "notes.md", "lost.png!", "b.jpg", "a.png", "c.svg"].map(item);
  const own = ["d.png", "e.png"].map(item);

  test("一组图：去重、跳过非图和取不到的草稿，各组只切自己的，点开的那张总在", () => {
    const gone = new Set([item("lost.png!").path]);
    const rows: Array<[typeof round, string, boolean, string[], number]> = [
      [round, "a.png", true, ["a.png", "b.jpg", "c.svg"], 0],
      [round, "c.svg", true, ["a.png", "b.jpg", "c.svg"], 2],
      [round, "b.jpg", false, ["a.png", "b.jpg"], 1],
      [own, "e.png", true, ["d.png", "e.png"], 1],
      [round, "lost.png!", true, ["a.png", "lost.png", "b.jpg", "c.svg"], 1],
      [own, "a.png", true, ["a.png"], 0],
    ];
    for (const [group, name, web, names, index] of rows) {
      const got = lightboxGallery(group, item(name), web, gone);
      assert.deepEqual([got.list.map((each) => each.path.split("/").at(-1)), got.index], [names, index], `${name} ${web}`);
    }
  });

  test("缩放钳在 1x 到上限、指针下那点不动，平移不拖出图边，回到 1x 居中", () => {
    const stage = { width: 400, height: 300 };
    const image = fitSize({ width: 200, height: 100 }, stage);
    assert.deepEqual(image, { width: 400, height: 200 });
    const twice = scaleZoom(FIT, 2, { x: 100, y: 0 }, image, stage);
    assert.deepEqual(twice, { scale: 2, x: -100, y: 0 });
    assert.equal(scaleZoom(twice, 100, { x: 0, y: 0 }, image, stage).scale, ZOOM_MAX);
    assert.deepEqual(scaleZoom(twice, 0.1, { x: 0, y: 0 }, image, stage), FIT);
    assert.deepEqual(panZoom(twice, -999, 999, image, stage), { scale: 2, x: -200, y: 50 });
    assert.deepEqual(panZoom(FIT, 50, 50, image, stage), FIT);
  });

  test("左右划：够远且明显横着才切", () => {
    const rows: Array<[number, number, number]> = [[-80, 10, 1], [80, -10, -1], [30, 0, 0], [80, 70, 0], [0, 200, 0]];
    for (const [dx, dy, step] of rows) assert.equal(swipeStep(dx, dy), step, `${dx},${dy}`);
  });
});
