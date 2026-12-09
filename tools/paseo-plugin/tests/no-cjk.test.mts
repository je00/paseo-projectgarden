// 中文字面量集中在词表：界面文案进 client/i18n/，会话标题进 shared/i18n/，开场白进 server/i18n/。
// 字符串、模板串、正则和 JSX 里的字都查，注释不查。确需认 pg 或计划文件里中文字样的，登记在 ALLOWED 并写明为什么。
// 跑法：npm test；只看某个文件还剩哪些：node tests/no-cjk.test.mts <文件>…
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const CJK = /[　-〿㐀-鿿＀-￯]/;
const DICTIONARY_DIRS = ["client/i18n/", "shared/i18n/", "server/i18n/"];

/** 文件 → 允许的字面量原文（含引号）和理由。 */
const ALLOWED: Record<string, { text: string; why: string }[]> = {
  "server/pg-launcher.ts": [
    { text: '"@rem # projectgarden：managed pg launcher"', why: "读 pgtool 写在 Windows 启动器里的归属标记" },
  ],
  "client/detail.ts": [
    { text: '"完成标准"', why: "认计划文件里旧叫法的验收标准小节（pg 不给 section_id）" },
    { text: '"探路结论"', why: "认探路步写进步文件的小节标题（pg 不给 section_id）" },
  ],
};

function sources(): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(join(ROOT, dir))) {
      // Keep "/" on every platform so the dictionary prefixes and ALLOWED keys match.
      const path = `${dir}/${name}`;
      if (statSync(join(ROOT, path)).isDirectory()) walk(path);
      else if (/\.tsx?$/.test(name)) out.push(path);
    }
  };
  for (const dir of ["client", "shared", "server"]) walk(dir);
  for (const name of readdirSync(ROOT)) if (/^index\..*\.tsx?$/.test(name)) out.push(name);
  return out.filter((f) => !DICTIONARY_DIRS.some((d) => f.startsWith(d))).sort();
}

export function cjkLiterals(file: string): string[] {
  const text = readFileSync(join(ROOT, file), "utf8");
  if (!CJK.test(text)) return [];
  const kind = file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
  const allowed = new Set((ALLOWED[file] ?? []).map((a) => a.text));
  const out: string[] = [];
  const visit = (node: ts.Node) => {
    const literal =
      ts.isStringLiteral(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node) ||
      ts.isRegularExpressionLiteral(node) ||
      node.kind === ts.SyntaxKind.JsxText;
    if (literal) {
      const raw = node.getText(sf);
      if (CJK.test(raw) && !allowed.has(raw)) {
        const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
        out.push(`${file}:${line} ${raw.trim().slice(0, 80)}`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

test("源码里除了词典没有中文字面量", () => {
  assert.deepEqual(sources().flatMap(cjkLiterals), []);
});

test("登记的例外都还在用（用不上了就删）", () => {
  const stale = Object.entries(ALLOWED).flatMap(([file, items]) => {
    const text = readFileSync(join(ROOT, file), "utf8");
    return items.filter((a) => !text.includes(a.text)).map((a) => `${file} ${a.text}`);
  });
  assert.deepEqual(stale, []);
});

if (process.argv.length > 2 && import.meta.url === `file://${process.argv[1]}`) {
  for (const f of process.argv.slice(2)) for (const line of cjkLiterals(relative(ROOT, join(process.cwd(), f)))) console.log(line);
}
