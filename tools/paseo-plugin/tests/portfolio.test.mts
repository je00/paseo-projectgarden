// 看板只从托管索引取项目，使用已校验的配置。临时 HOME 与 PASEO_HOME 隔离本机索引。
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";

const home = realpathSync(mkdtempSync(join(tmpdir(), "pg-portfolio-")));
after(() => rmSync(home, { recursive: true, force: true }));
process.env.HOME = home;
process.env.PASEO_HOME = join(home, "paseo");
const store = join(home, "paseo", "plugin-data", "projectgarden");

function write(path: string, data: unknown) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(data));
}

test("只列托管索引的项目，并从已校验的配置取仓库", async () => {
  const { portfolio } = await import("../server/projects.ts");
  const code = join(home, "suite", "code");
  const other = join(home, "suite", "other");
  const legacy = join(home, "legacy", "retired-config.json");
  write(legacy, { name: "旧项目" });
  write(join(home, ".config", "projectgarden", "portfolio.json"), { projects: [legacy] });
  assert.deepEqual(await portfolio(), []);

  const key = "remote:git.example.test/team/code";
  const child = "remote:git.example.test/team/other";
  const dir = "code-123456789a";
  const plan = join(store, "plans", dir);
  const config = join(plan, "config.json");
  write(join(store, "projects.json"), {
    version: 1,
    projects: { [key]: { dir, root: code, repos: { [child]: other } } },
  });
  write(config, {
    name: "托管项目",
    gated: ["trunk"],
    read_first: { step: ["{plan_dir}/steps.md"], deploy: ["DEPLOY.md"] },
    language: "en",
    project_dir: "..",
    repos: [{ name: "code", path: "." }, { name: "other", path: "../other" }],
  });
  const git = (...args: string[]) => execFileSync("git", ["-C", plan, ...args]);
  git("init", "-q");
  git("add", "config.json");
  git("-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-qm", "docs: 起计划");
  git("update-ref", "refs/pg/validated", "HEAD");
  write(config, { name: "未提交的编辑", repos: [{ name: "draft", path: "../draft" }] });

  assert.deepEqual(await portfolio(), [{
    name: "托管项目",
    config,
    root: code,
    repos: [{ name: "code", path: code }, { name: "other", path: other }],
    main: "trunk",
    readFirst: { step: ["{plan_dir}/steps.md"], deploy: ["DEPLOY.md"] },
    key,
    keys: [key, child],
    plan,
    language: "en",
  }]);
  git("update-ref", "-d", "refs/pg/validated");
  const [broken] = await portfolio();
  assert.equal(broken.name, "code");
  assert.deepEqual(broken.repos, []);
  assert.equal(broken.language, "en", "读不到配置的按英文");
});
