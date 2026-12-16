import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, relative, resolve } from "node:path";
import { test } from "node:test";
import { execCommand } from "@getpaseo/plugin/server";
import toolchain from "../../../spec/fixtures/toolchain.json" with { type: "json" };

const plugin = resolve(import.meta.dirname, "..");
const root = resolve(plugin, "../..");
const pgtool = "tools/pgtool/src/pgtool";
const skills = "plugins/projectgarden/skills";
const skillNames = [...toolchain.skills].sort();

function filesIn(directory: string) {
  return readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(directory, join(entry.parentPath, entry.name))).sort();
}

function assertCopies(source: string, target: string, files = filesIn(source)) {
  assert.deepEqual(filesIn(target), files);
  for (const file of files) {
    assert.deepEqual(readFileSync(join(target, file)), readFileSync(join(source, file)), file);
  }
}

test("npm pack 从源码组装完整独立包，并清理打包副本", async (t) => {
  // A temporary checkout lets npm run both lifecycle hooks without changing the developer's plugin directory.
  const temp = mkdtempSync(join(realpathSync(tmpdir()), "projectgarden-pack-"));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const checkout = join(temp, "source checkout");
  const fixture = join(checkout, "tools", "paseo-plugin");
  for (const path of [skills, "LICENSE"]) {
    cpSync(join(root, path), join(checkout, path), { recursive: true });
  }
  // Seed the ignored bytecode below so the fixture does not copy any generated caches from the working tree.
  cpSync(join(root, pgtool), join(checkout, pgtool), {
    recursive: true,
    filter: (path) => basename(path) !== "__pycache__" && !/\.py[co]$/.test(path),
  });
  cpSync(plugin, fixture, {
    recursive: true,
    filter: (path) => !["bundled", "LICENSE", "node_modules", "package-lock.json"].includes(relative(plugin, path)),
  });
  const cache = join(checkout, pgtool, "__pycache__");
  mkdirSync(cache, { recursive: true });
  writeFileSync(join(cache, "marker.txt"), "ignored directory");
  for (const ext of ["pyc", "pyo"]) writeFileSync(join(checkout, pgtool, `unused.${ext}`), "ignored bytecode");
  const dependency = join(fixture, "node_modules", "dev-only");
  mkdirSync(dependency, { recursive: true });
  writeFileSync(join(dependency, "package.json"), '{"name":"dev-only","version":"1.0.0"}');

  const { stdout } = await execCommand("npm", ["pack", "--offline", "--json", "--pack-destination", temp], { cwd: fixture, timeout: 30_000 });
  const [{ filename }] = JSON.parse(stdout);
  assert.match(filename, /^paseo-projectgarden-[\w.-]+\.tgz$/);
  // GNU tar reads "C:" in a Windows path as a remote host, so extract by relative name.
  execFileSync("tar", ["-xf", filename], { cwd: temp });
  const installed = join(temp, "package");
  const packageInfo = JSON.parse(readFileSync(join(installed, "package.json"), "utf8"));
  assert.equal(packageInfo.license, "Apache-2.0");
  assert.equal(packageInfo.publishConfig.access, "public");
  assert.equal(packageInfo.private, undefined);
  assert.deepEqual(readFileSync(join(installed, "LICENSE")), readFileSync(join(root, "LICENSE")));
  const python = join(checkout, pgtool);
  const sources = filesIn(python).filter((file) => !file.split(/[\\/]/).includes("__pycache__") && !/\.py[co]$/.test(file));
  assertCopies(python, join(installed, "bundled", "pgtool"), sources);
  const installedSkills = join(installed, "bundled", "skills");
  assert.deepEqual(readdirSync(installedSkills).sort(), skillNames);
  for (const skill of skillNames) assertCopies(join(root, skills, skill), join(installedSkills, skill));
  assertCopies(join(plugin, "assets"), join(installed, "assets"));
  for (const file of ["OVERVIEW.md", "OVERVIEW.zh-CN.md", "paseo-plugin.json", "index.client.tsx", "index.server.ts"]) {
    assert.deepEqual(readFileSync(join(installed, file)), readFileSync(join(plugin, file)));
  }
  for (const dir of ["client", "server", "shared"]) assertCopies(join(plugin, dir), join(installed, dir));
  for (const path of ["tests", "node_modules", "scripts"]) assert.ok(!existsSync(join(installed, path)), path);
  for (const path of ["bundled", "LICENSE"]) assert.ok(!existsSync(join(fixture, path)), path);

  // A skill directory with references but no entry point must fail prepack and leave no partial bundle.
  rmSync(join(checkout, skills, "pg-domain-modeling", "SKILL.md"));
  assert.throws(() => execFileSync(process.execPath, ["scripts/bundle.mjs", "sync"], { cwd: fixture, stdio: "pipe" }),
    /pg-domain-modeling.*SKILL\.md/);
  assert.ok(!existsSync(join(fixture, "bundled")));
});
