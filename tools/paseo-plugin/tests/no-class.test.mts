// 客户端能走到的代码（index.client.*、client/、shared/）不写 class：旧版移动端 Hermes 编插件包时认不得 class 语法
// （报 invalid statement encountered.），Paseo 打包又不降级它。按语法树查，注释、字符串和 budget.class 这类属性名不算。
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

function clientSources(): string[] {
  const out = readdirSync(ROOT).filter((name) => /^index\.client\.tsx?$/.test(name));
  const walk = (dir: string) => {
    for (const name of readdirSync(join(ROOT, dir))) {
      const path = join(dir, name);
      if (statSync(join(ROOT, path)).isDirectory()) walk(path);
      else if (/\.tsx?$/.test(name)) out.push(path);
    }
  };
  for (const dir of ["client", "shared"]) walk(dir);
  return out.sort();
}

export function classesIn(file: string, text: string): string[] {
  if (!text.includes("class")) return [];
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isClassDeclaration(node) || ts.isClassExpression(node)) {
      out.push(`${file}:${sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

test("查得出 class 声明和表达式，注释、字符串、属性名不算", () => {
  const cases: [string, number][] = [
    ["export class A {}", 1],
    ["const B = class {};", 1],
    ["// class C {}\nconst s = 'class D {}'; const t = budget.class; const u = { class: 1 };", 0],
  ];
  for (const [text, found] of cases) assert.equal(classesIn("x.ts", text).length, found, text);
});

test("客户端能走到的代码里没有 class", () => {
  const files = clientSources();
  assert.ok(files.length > 10, "没扫到客户端源文件");
  const found = files.flatMap((file) => classesIn(file, readFileSync(join(ROOT, file), "utf8")));
  assert.deepEqual(found, [], `改成接口加工厂函数：${found.join("、")}`);
});
