// 看板上的 Markdown 先转义落单的「~」（client/words.ts escapeSingleTilde）：Paseo 的 Markdown 把一对单「~」画成删除线，
// 「~/.config/…」「30~60」两处出现在一段里，中间整段就划掉。连着的「~~」、已转义的、代码里的原样不动；
// 正文里的标题压到正文字号（demoteHeadings）：Paseo 画 h1–h4 比正文大，压过外面的折叠标题和卡头。
// Paseo 自动连路径时全角标点和后面的中文也算路径字（spacePathPunct）：会被连成一个链接的路径和全角标点之间插半角空格，
// Paseo 本来不连的地方不动。
// 插件里只有共享的 BoardMarkdown 直接用 Paseo 的 Markdown，两样都在那里做，新页面绕不过去。
// 提问卡外层的说明和理由不走 Markdown，拆成几行几截（inlineMarkdown）自己画，不露原始记号；说明超过 3 行（detailLong）折起来。
// 单题详情弹窗里的说明和理由拆成块（detailBlocks）：段落、标题、分层列表、引用、代码块、分割线，全露。
// 跑法：npm test。
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { liveState } from "../client/live.ts";
import {
  boardMarkdown,
  cardSegments,
  demoteHeadings,
  type DetailBlock,
  detailBlocks,
  detailLong,
  escapeSingleTilde,
  inlineMarkdown,
  liveWord,
  planLiveWord,
  sessionSubLine,
  spacePathPunct,
} from "../client/words.ts";
import { EN, ZH } from "./i18n.mts";

test("规划会话在跑时按需求是否敲定写澄清中或细化中，停下来和做步的会话按原来的状态写", () => {
  const background = liveState({ status: "idle", pending: 0, background: 1, attention: false });
  for (const [i18n, clarifying, detailing, running] of [
    [ZH, "澄清中", "细化中", "进行中"],
    [EN, "Clarifying", "Detailing", "Running"],
  ] as const) {
    for (const state of ["run", background] as const) {
      assert.equal(planLiveWord(i18n, state, "to-clarify"), clarifying);
      assert.equal(planLiveWord(i18n, state, "clarified"), detailing);
    }
    for (const state of ["wait", "finished", "idle", "error"] as const) {
      assert.equal(planLiveWord(i18n, state, "clarified"), liveWord(i18n, state));
    }
    assert.equal(liveWord(i18n, "run"), running);
  }
});

test("时间轴的会话子行：在跑写立项中、澄清中、细化中并转圈，别的状态写等你回话、本轮结束、会话空闲、出错不转；会话名照原样，没标题写编号", () => {
  const words = {
    zh: { run: { promote: "立项中", clarify: "澄清中", detail: "细化中" }, wait: "等你回话", finished: "本轮结束", idle: "会话空闲", error: "出错", colon: "：" },
    en: { run: { promote: "Promoting", clarify: "Clarifying", detail: "Detailing" }, wait: "Waiting for you", finished: "Turn finished", idle: "Session idle", error: "Error", colon: ": " },
  } as const;
  for (const [i18n, w] of [[ZH, words.zh], [EN, words.en]] as const) {
    for (const kind of ["promote", "clarify", "detail"] as const) {
      for (const state of ["run", "wait", "finished", "idle", "error"] as const) {
        const word = state === "run" ? w.run[kind] : w[state];
        const named = sessionSubLine(i18n, kind, state, { id: "agent-1", title: "项目管理 立项：看板 A" });
        assert.deepEqual(named, { spin: state === "run", state, text: `${word}${w.colon}项目管理 立项：看板 A` }, `${kind} ${state}`);
        assert.equal(sessionSubLine(i18n, kind, state, { id: "agent-1", title: null }).text, `${word}${w.colon}agent-1`);
        assert.equal(sessionSubLine(i18n, kind, state, { id: "agent-1", title: "" }).text, `${word}${w.colon}agent-1`);
      }
    }
  }
});

/** 每条 [说明, 原文, 改后]；改后给 null 是原样不动。 */
type Case = [string, string, string | null];
function table(fn: (text: string) => string, cases: Case[]) {
  for (const [name, from, to] of cases) test(name, () => assert.equal(fn(from), to ?? from));
}

describe("落单的「~」转义", () => {
  table(escapeSingleTilde, [
    ["等你去办里两处家目录路径（11-30 划掉一大段的那条）", "转过去 ~/.config/pg/ 只写 ~/.cache/pg/，占满", "转过去 \\~/.config/pg/ 只写 \\~/.cache/pg/，占满"],
    ["中文数值区间", "约 30~60 分钟，重试 10~20 次", "约 30\\~60 分钟，重试 10\\~20 次"],
    ["连着的「~~」是有意的删除线，不动", "~~已删除~~ 和 ~/a；a ~~~ b", "~~已删除~~ 和 \\~/a；a ~~~ b"],
    ["已转义的不重复转义", "\\~/a", null],
    ["双反斜杠后面的「~」照样转义", "\\\\~/a", "\\\\\\~/a"],
    ["三反斜杠后面的已转义", "\\\\\\~/a", null],
    ["「```」和「~~~」围栏里原样，围栏外照转", "前 ~/a\n```sh\ncp ~/a ~/b\n```\n中 ~/b\n~~~\nls ~/c ~/d\n~~~\n后 ~/e", "前 \\~/a\n```sh\ncp ~/a ~/b\n```\n中 \\~/b\n~~~\nls ~/c ~/d\n~~~\n后 \\~/e"],
    ["列表里缩进的围栏也认", "- 跑：\n    ```\n    cd ~/a\n    ```\n- ~/b", "- 跑：\n    ```\n    cd ~/a\n    ```\n- \\~/b"],
    ["没闭合的围栏到结尾都算代码", "```\n~/a ~/b", null],
    ["短围栏关不上长围栏", "````\n```\n~/a\n````\n~/b", "````\n```\n~/a\n````\n\\~/b"],
    ["单反引号的行内代码里原样", "`~/a` 和 ~/b", "`~/a` 和 \\~/b"],
    ["多反引号的行内代码里原样", "``a ` ~/b`` 和 ~/c", "``a ` ~/b`` 和 \\~/c"],
    ["跨行的行内代码里原样", "`a\n~/b` ~/c", "`a\n~/b` \\~/c"],
    ["配不上的反引号只是字，后面照转", "`` 没闭合 ~/a ` ~/b", "`` 没闭合 \\~/a ` \\~/b"],
    ["转义了的反引号不开行内代码", "\\`~/a` ~/b", "\\`\\~/a` \\~/b"],
    ["没有「~」的原样返回", "# 标题\n\n- 一条 `代码`\n\n```\nx\n```", null],
  ]);
});

describe("正文标题压到正文字号", () => {
  table(demoteHeadings, [
    ["一至三级改成 h5", "# 甲\n## 乙\n### 丙", "##### 甲\n##### 乙\n##### 丙"],
    ["四至六级改成 h6", "#### 甲\n##### 乙\n###### 丙", "###### 甲\n###### 乙\n###### 丙"],
    ["零到三格缩进照认、照留；空标题、制表符分隔也认", "   ## 甲\n##\n##\t乙", "   ##### 甲\n#####\n#####\t乙"],
    ["四格或制表符缩进、「#」后不空格、七个「#」都不是标题", "    ## 甲\n\n\t## 乙\n\n#5 号\n\n####### 丙", null],
    ["标题里的行内代码、链接、加粗和收尾「#」照留", "## 改 `a.ts` 的 **字号**，见 [需求](a.md) ##", "##### 改 `a.ts` 的 **字号**，见 [需求](a.md) ##"],
    ["Setext 标题改成 h5", "前言\n\n大标题\n===\n正文", "前言\n\n##### 大标题\n正文"],
    ["Setext 多行段落并成一行，下划线可带缩进和尾空格", "第一行\n第二行\n  ---  ", "##### 第一行 第二行"],
    ["空行、标题后的分割线不动", "段落\n\n---\n## 甲\n---", "段落\n\n---\n##### 甲\n---"],
    ["列表、续行、引用、缩进代码后的分割线不动", "- 一条\n---\n- 一条\n  接着\n---\n1. 一条\n---\n> 引用\n---\n\n    代码\n---", null],
    ["「- - -」「***」是分割线；列表后的「===」不是标题", "段落\n- - -\n段落\n***\n- 一条\n===", null],
    ["围栏里的「#」原样，长围栏、缩进围栏照认", "# 外\n```sh\n# 注释\n```\n~~~\n## 注释\n~~~\n````\n```\n# 里\n````\n- 跑：\n    ```\n    # 里\n    ```\n## 外", "##### 外\n```sh\n# 注释\n```\n~~~\n## 注释\n~~~\n````\n```\n# 里\n````\n- 跑：\n    ```\n    # 里\n    ```\n##### 外"],
    ["没闭合的围栏到结尾都算代码；围栏隔开的段落不被「---」变成标题", "段落\n```\nx\n```\n---\n```\n# 里\n段落\n---", null],
    ["没有标题的原样返回", "- 一条 `代码`\n\n段落 **加粗**\n\n| a | b |\n|---|---|\n| 1 | 2 |", null],
  ]);

  test("跟落单「~」转义串起来：标题压了、「~」也转了", () => {
    assert.equal(escapeSingleTilde(demoteHeadings("## 放在 ~/a\n\n约 30~60 分钟")), "##### 放在 \\~/a\n\n约 30\\~60 分钟");
  });
});

describe("路径和紧跟的全角标点隔开", () => {
  table(spacePathPunct, [
    ["等你去办里路径后跟全角逗号（11-30 整段连成绿链接的那条）", "转过去 ~/.cache/projectgarden/，中间会故意把", "转过去 ~/.cache/projectgarden/ ，中间会故意把"],
    ["绝对路径后跟句号和中文", "日志在 /tmp/pg/a.log。然后看", "日志在 /tmp/pg/a.log 。然后看"],
    ["相对路径前面粘着中文和全角逗号，两边都隔开", "改的是：tools/paseo-plugin/client，再跑", "改的是： tools/paseo-plugin/client ，再跑"],
    ["只带扩展名的文件名前面粘着中文和全角逗号", "改了，words.ts 加一条", "改了， words.ts 加一条"],
    ["带行号的文件名前面粘着中文也隔开；后面粘全角标点的 Paseo 本来就不连，不动", "改了，words.ts:12 和 client/a.ts:3。", "改了， words.ts:12 和 client/a.ts:3。"],
    ["一段里两处都隔开", "先看 ~/a/b，再看 ~/c/d；完", "先看 ~/a/b ，再看 ~/c/d ；完"],
    ["中文目录名照算路径，不拆", "读 工作/通用.md 再说", null],
    ["Paseo 本来就不连的不动：全角括号括着、前面粘中文", "看「~/a/b」和放在~/c/d，", null],
    ["没有 ASCII 字母的不算路径", "和/或，一半/一半。", null],
    ["已有半角空格的不动", "在 ~/a/b ，然后", null],
    ["网址不动", "见 https://example.com/a/b，然后", null],
    ["行内代码和围栏里原样", "`~/a/b，c` 和\n```\n~/a/b，c\n```", null],
    ["转义的反引号不开行内代码，后面照隔", "\\`~/a/b，c", "\\`~/a/b ，c"],
    ["没有路径的原样返回", "# 标题\n\n中文，中文。", null],
  ]);

  test("看板正文三样串起来：标题压了、路径隔开、「~」转义", () => {
    assert.equal(boardMarkdown("## 放在 ~/a/b，再说\n\n约 30~60 分钟"), "##### 放在 \\~/a/b ，再说\n\n约 30\\~60 分钟");
  });
});

describe("Paseo 的 Markdown 只在共享封装里用", () => {
  test("client/*.tsx 里只有 parts.tsx 从 @getpaseo/plugin/client/ui 引 Markdown", () => {
    const dir = new URL("../client/", import.meta.url);
    const users = readdirSync(dir)
      .filter((name) => name.endsWith(".tsx") || name.endsWith(".ts"))
      .filter((name) => {
        const source = readFileSync(new URL(name, dir), "utf8");
        return [...source.matchAll(/import\s*\{([^}]*)\}\s*from\s*["']@getpaseo\/plugin\/client\/ui["']/g)].some((m) =>
          /\bMarkdown\b/.test(m[1]),
        );
      });
    assert.deepEqual(users, ["parts.tsx"]);
    const parts = readFileSync(new URL("parts.tsx", dir), "utf8");
    assert.equal([...parts.matchAll(/<Markdown>/g)].length, 1, "parts.tsx 里 <Markdown> 只在 BoardMarkdown 里出现一次");
    assert.match(parts, /<Markdown>\{boardMarkdown\(children\)\}<\/Markdown>/);
  });
});

describe("提问卡外层的行内 Markdown：拆成几行几截，不露原始记号", () => {
  /** 每截写成「类:字」，普通字只写字，链接后面带「→地址」（字就是地址的不重复写）；一行几截用「|」连，几行是数组。 */
  const show = (text: string) =>
    inlineMarkdown(text).map((line) =>
      line.map((p) => (p.kind === "text" ? p.text : p.kind === "link" && p.href !== p.text ? `link:${p.text}→${p.href}` : `${p.kind}:${p.text}`)).join("|"),
    );
  const cases: [string, string, string[]][] = [
    ["粗体、斜体、行内代码", "先 **看** `pg next` 再 *想*", ["先 |bold:看| |code:pg next| 再 |italic:想"]],
    ["粗体里的代码照是代码", "**用 `x` 跑**", ["bold:用 |code:x|bold: 跑"]],
    ["链接带地址，图片只留字，尖括号网址去掉括号", "看 [**需求页**](https://a.b/c) 和 ![图](i.png)，<mailto:a@x.y>", ["看 |link:需求页→https://a.b/c| 和 图，|link:mailto:a@x.y"]],
    ["地址里成对的括号、尖括号包着的地址、标题都认", '[甲](https://a.b/x_(y)) [乙](<https://a.b/c> "题")', ["link:甲→https://a.b/x_(y)| |link:乙→https://a.b/c"]],
    ["不是 http、https、mailto 的链接只留字", "[甲](javascript:alert(1)) [乙](file:///etc) [丙](a.md) <ftp://x> data:x", ["甲 乙 丙 <ftp://x> data:x"]],
    ["裸网址：尾部英文标点和落单的右括号不算，成对的括号算", "see https://a.b/c_(d). (http://x.y/z), HTTPS://Q.R?!", ["see |link:https://a.b/c_(d)|. (|link:http://x.y/z|), |link:HTTPS://Q.R|?!"]],
    ["裸网址：全角标点和紧跟的汉字不算", "开 http://127.0.0.1:80后看 https://a.b/?q=1。（https://c.d）", ["开 |link:http://127.0.0.1:80|后看 |link:https://a.b/?q=1|。（|link:https://c.d|）"]],
    ["粗体里的网址照是链接；代码里的、粘在字母后的、只有协议头的不算", "**https://a.b** `https://c.d` xhttps://e.f http://", ["link:https://a.b| |code:https://c.d| xhttps://e.f http://"]],
    ["行首列表符换成圆点，缩进照留；数字列表不动", "- 甲\n  * 乙\n+ 丙\n1. 丁", ["· 甲", "  · 乙", "· 丙", "1. 丁"]],
    ["标题、引用去掉前缀，空行、分割线、下划线不占行", "## 背景 ##\n\n> 引一句\n---\n正文\n===", ["背景", "引一句", "正文"]],
    ["代码围栏去掉、里面整行是代码，空行不要", "前\n```sh\npg take x\n\n```\n后", ["前", "code:pg take x", "后"]],
    ["配不上的记号、乘号、转义照字面", "2 * 3 *、**没收尾 \\*字\\* a`b", ["2 * 3 *、**没收尾 *字* a`b"]],
    ["双反引号的代码里可以有反引号", "``a ` b``", ["code:a ` b"]],
    ["「***」粗斜体按粗体画，不露星号", "约 ***两天*** 完", ["约 |bold:两天| 完"]],
  ];
  for (const [what, text, want] of cases) test(what, () => assert.deepEqual(show(text), want));

  const longs: [string, number, number | null, boolean][] = [
    ["3 行、还没量出来", 3, null, false],
    ["拆出来 4 行", 4, null, true],
    ["1 行折成 4 行", 1, 4 * 19, true],
    ["量出来 3 行多一点（半行以内）", 2, 3.4 * 19, false],
  ];
  for (const [what, lines, full, want] of longs) test(`说明超过 3 行：${what}`, () => assert.equal(detailLong(lines, full, 19), want));
  test("整卡背景说明露 4 行：4 行不算长，5 行、折成 5 行算", () =>
    assert.deepEqual([detailLong(4, 4 * 19, 19, 4), detailLong(5, null, 19, 4), detailLong(1, 5 * 19, 19, 4)], [false, true, true]));
});

describe("卡面说明切成正文段和代码框", () => {
  const show = (text: string) => cardSegments(text).map((segment) => `${segment.kind}:${segment.text}`);
  const cases: [string, string, string[]][] = [
    ["没有代码块是一段正文", "甲\n\n`乙`", ["text:甲\n\n`乙`"]],
    ["围栏前后各成一段，去掉围栏和围栏缩进，里面缩进照留", "跑：\n  ```sh\n  a \\\n    b\n  ```\n然后\n~~~\nc", ["text:跑：", "code:a \\\n  b", "text:然后", "code:c"]],
    ["引用里的围栏也出代码框", "> 跑：\n> ```\n> a\n> ```\n完", ["text:跑：", "code:a", "text:完"]],
    ["空围栏、只剩分割线的正文段不出", "```\n```\n---\n```\nx\n```", ["code:x"]],
  ];
  for (const [what, text, want] of cases) test(what, () => assert.deepEqual(show(text), want));
});

describe("单题详情弹窗的块级 Markdown：拆成块，全露、不露原始记号", () => {
  /** 一行写成「类:字」连「|」，几行用「 / 」连；一块一个字符串，引用里的块套在「> [ ]」里，列表项前按层缩进两格。 */
  const line = (pieces: readonly { kind: string; text: string }[]) => pieces.map((p) => (p.kind === "text" ? p.text : `${p.kind}:${p.text}`)).join("|");
  const show = (blocks: readonly DetailBlock[]): string[] =>
    blocks.map((b) =>
      b.kind === "paragraph" || b.kind === "heading"
        ? `${b.kind === "heading" ? "h" : "p"} ${b.lines.map(line).join(" / ")}`
        : b.kind === "list"
          ? `ul ${b.items.map((i) => `${"  ".repeat(i.depth)}${i.marker} ${i.lines.map(line).join(" / ")}`).join(" ; ")}`
          : b.kind === "quote"
            ? `> [${show(b.blocks).join(", ")}]`
            : b.kind === "code"
              ? `code ${b.text}`
              : "hr",
    );
  const cases: [string, string, string[]][] = [
    ["空行分段，段内换行照留，行首空白去掉", "甲\n  乙\n\n\n丙", ["p 甲 / 乙", "p 丙"]],
    ["ATX 标题去掉前后的「#」，「C#」不动", "## 背景 ##\n# 用 C#\n#", ["h 背景", "h 用 C#"]],
    ["Setext 标题：段落下一行「===」「---」", "大标题\n===\n小标题\n---", ["h 大标题", "h 小标题"]],
    ["分割线单独成块，空行后的「---」不是标题", "甲\n\n---\n\n* * *", ["p 甲", "hr", "hr"]],
    ["无序列表按缩进分层，有序列表留原序号", "- 一\n  * 二\n    + 三\n- 四\n3. 五\n4) 六", ["ul · 一 ;   · 二 ;     · 三 ; · 四 ; 3. 五 ; 4) 六"]],
    ["列表项紧跟的行、空行后缩进的行接在那一项里，不缩进的另起一段", "- 甲\n接着\n\n  再一段\n\n乙", ["ul · 甲 / 接着 / 再一段", "p 乙"]],
    ["段落后直接起列表", "前言：\n- 甲", ["p 前言：", "ul · 甲"]],
    ["引用去掉「>」，里面再拆块", "> 引 *一句*\n>\n> - 甲", ["> [p 引 |italic:一句, ul · 甲]"]],
    ["代码围栏：去掉围栏和围栏缩进，里面的空行、缩进照留，头尾空行不要", "  ```ts\n\n  a\n\n    b\n  ```\n后", ["code a\n\n  b", "p 后"]],
    ["「~~~」围栏、没收尾的围栏到末尾，空围栏不出块", "~~~\n```\n~~~\n```\n\n```\n```\nx", ["code ```", "code x"]],
    ["信息串带「`」的不是围栏", "```a`b```", ["p code:a`b"]],
    ["行内粗体、斜体、代码、链接、转义，行尾换行的反斜杠去掉", "**粗** *斜* `码` [链](u) \\*字\\*\\\n下", ["p bold:粗| |italic:斜| |code:码| 链 *字* / 下"]],
  ];
  for (const [what, text, want] of cases) test(what, () => assert.deepEqual(show(detailBlocks(text)), want));
  test("换行写法统一：\\r\\n、\\r 跟 \\n 一样", () => assert.deepEqual(detailBlocks("甲\r\n乙\r丙"), detailBlocks("甲\n乙\n丙")));
});
