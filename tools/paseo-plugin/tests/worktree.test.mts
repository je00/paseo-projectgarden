// 做一步、接手一步的工作区（server/worktree.ts）：分支本地远端都没有就从远端主干分出来，有就接着它开，
// 别处已有工作副本就绑过去；读回检出的分支对不上，刚建的归档掉并报错。
// Paseo 和 git 都换成假的。
// 跑法：npm test。
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  checkedOutAt,
  type Deps,
  dropMadeBranch,
  type Git,
  mainBranchOf,
  openStepWorkspace,
  type Repo,
  type WorkspaceSource,
} from "../server/worktree.ts";

const ROOT = "/work/shop";
const REPOS: Repo[] = [
  { name: "shop", path: ROOT },
  { name: "ops", path: `${ROOT}/ops` },
];

/** 假的 git 和 Paseo：refs 是各共用检出里有的引用，trees 是 git worktree list 列的（第一份是共用检出），heads 是各目录检出的分支。 */
function fake(over: {
  refs?: Record<string, string[]>;
  trees?: Record<string, { path: string; branch: string }[]>;
  heads?: Record<string, string>;
  projects?: { projectId: string; projectRootPath: string }[];
  workspaces?: { id: string; directory: string | null }[];
  madeAt?: (source: WorkspaceSource) => string | null;
}) {
  const created: { source: WorkspaceSource; title: string }[] = [];
  const archived: string[] = [];
  const opened: string[] = [];
  const heads = { ...over.heads };
  const deps: Deps = {
    async git(cwd, args) {
      if (args[0] === "worktree") {
        const trees = over.trees?.[cwd] ?? [{ path: cwd, branch: "main" }];
        return { ok: true, stdout: trees.map((t) => `worktree ${t.path}\nHEAD abc\nbranch refs/heads/${t.branch}\n`).join("\n") };
      }
      if (args[0] === "rev-parse" && args[1] === "HEAD") return { ok: true, stdout: "base1\n" };
      if (args[0] === "rev-parse") {
        const refs = over.refs ? over.refs[cwd] ?? [] : ["refs/remotes/origin/main"];
        return { ok: refs.includes(args.at(-1)!), stdout: "" };
      }
      if (args[0] === "symbolic-ref") return cwd in heads ? { ok: true, stdout: `${heads[cwd]}\n` } : { ok: false, stdout: "" };
      throw new Error(`没想到的 git ${args.join(" ")}`);
    },
    realpath: async (path) => path.replace(/^\/tmp\//, "/private/tmp/"),
    projects: async () => over.projects ?? [{ projectId: "proj-shop", projectRootPath: ROOT }],
    async openProject(root) {
      opened.push(root);
      return "proj-new";
    },
    workspaces: async () => over.workspaces ?? [],
    async create(source, title) {
      created.push({ source, title });
      const directory = over.madeAt ? over.madeAt(source) : `/paseo/worktrees/h/${"worktreeSlug" in source ? source.worktreeSlug : "x"}`;
      // Paseo 开出来的副本检出的分支：没另说就是要的那个
      if (directory && !(directory in heads))
        heads[directory] = source.kind === "directory" ? "?" : source.action === "branch-off" ? source.branchName : source.refName;
      return { id: `ws-${created.length}`, directory };
    },
    ref: (id, directory) => ({ id, directory }),
    async archive(id) {
      archived.push(id);
    },
  };
  return { deps, created, archived, opened };
}

const input = (over: Partial<Parameters<typeof openStepWorkspace>[1]> = {}) => ({
  root: ROOT,
  branches: [{ repo: "shop", branch: "add-cart" }],
  repos: REPOS,
  slug: "add-cart",
  base: "main",
  title: "商城 加购物车",
  ...over,
});

describe("开哪个仓库的工作副本", () => {
  test("主仓库在这一步里就用主仓库，不在就用第一个分支", () => {
    const both = [
      { repo: "ops", branch: "x" },
      { repo: "shop", branch: "x" },
    ];
    assert.deepEqual(mainBranchOf(both, REPOS), { repo: "shop", branch: "x", shared: ROOT });
    assert.deepEqual(mainBranchOf([{ repo: "ops", branch: "y" }], REPOS), { repo: "ops", branch: "y", shared: `${ROOT}/ops` });
    assert.deepEqual(mainBranchOf([], REPOS), { code: "step-no-branches", params: {}, detail: null });
    assert.deepEqual(mainBranchOf([{ repo: "gone", branch: "y" }], REPOS), { code: "repo-not-configured", params: { repo: "gone" }, detail: null });
  });
  test("git worktree list 里认出检出着这个分支的那份，第一份是共用检出", () => {
    const list = "worktree /a\nHEAD 1\nbranch refs/heads/main\n\nworktree /b\nHEAD 2\nbranch refs/heads/feat\n\nworktree /c\nHEAD 3\ndetached\n";
    assert.deepEqual(checkedOutAt(list, "feat"), { path: "/b", shared: false });
    assert.deepEqual(checkedOutAt(list, "main"), { path: "/a", shared: true });
    assert.equal(checkedOutAt(list, "fea"), null);
  });
});

describe("建工作区", () => {
  test("新开：本地远端都没有，从远端主干分出来，分支名是步的分支、副本名是步短名，挂在项目下", async () => {
    const f = fake({ refs: { [ROOT]: ["refs/remotes/origin/main", "refs/heads/main"] } });
    const out = await openStepWorkspace(f.deps, input());
    assert.ok(out && !("code" in out));
    assert.deepEqual(f.created, [
      {
        source: {
          kind: "worktree",
          cwd: ROOT,
          projectId: "proj-shop",
          action: "branch-off",
          branchName: "add-cart",
          worktreeSlug: "add-cart",
          baseBranch: "origin/main",
        },
        title: "商城 加购物车",
      },
    ]);
    assert.deepEqual(out, {
      workspace: { id: "ws-1", directory: "/paseo/worktrees/h/add-cart" },
      created: true,
      directory: "/paseo/worktrees/h/add-cart",
      kept: true,
      main: { repo: "shop", branch: "add-cart", shared: ROOT },
      made: { shared: ROOT, branch: "add-cart", sha: "base1" },
    });
    assert.deepEqual(f.archived, []);
  });
  test("没有远端主干时用本地默认分支，零提交时不建工作区", async () => {
    const f = fake({ refs: { [ROOT]: ["refs/heads/trunk"] } });
    const local = await openStepWorkspace(f.deps, input({ base: "trunk" }));
    assert.ok(!("code" in local));
    const source = f.created[0]?.source;
    assert.equal(source && "baseBranch" in source && source.baseBranch, "trunk");
    for (const [refs, code] of [[[], "zero_commit"], [["HEAD^{commit}"], "worktree-base-missing"]] as const) {
      const missing = fake({ refs: { [ROOT]: [...refs] } });
      const result = await openStepWorkspace(missing.deps, input());
      assert.equal("code" in result && result.code, code);
      assert.equal(missing.created.length, 0);
    }
  });
  test("接着已有分支开：本地有或只在远端有，都用 checkout，不出现 <名>-1", async () => {
    for (const ref of ["refs/heads/add-cart", "refs/remotes/origin/add-cart"]) {
      const f = fake({ refs: { [ROOT]: [ref] } });
      const out = await openStepWorkspace(f.deps, input());
      assert.ok(out && !("code" in out), ref);
      assert.deepEqual(f.created[0]!.source, {
        kind: "worktree",
        cwd: ROOT,
        projectId: "proj-shop",
        action: "checkout",
        refName: "add-cart",
        worktreeSlug: "add-cart",
      });
    }
  });
  test("读回对不上（Paseo 开成了 add-cart-1）：归档刚建的，报出读到的分支", async () => {
    const f = fake({ refs: { [ROOT]: ["refs/heads/main"] }, heads: { "/paseo/worktrees/h/add-cart": "add-cart-1" } });
    const out = await openStepWorkspace(f.deps, input());
    assert.deepEqual(out, {
      code: "worktree-wrong-branch-archived",
      params: { directory: "/paseo/worktrees/h/add-cart", got: "add-cart-1", branch: "add-cart" },
      detail: null,
    });
    assert.deepEqual(f.archived, ["ws-1"]);
  });
  test("读回没有目录、读不到分支：也归档、报错", async () => {
    const f = fake({ refs: { [ROOT]: ["refs/heads/main"] }, madeAt: () => null });
    assert.deepEqual(await openStepWorkspace(f.deps, input()), {
      code: "worktree-wrong-branch-archived",
      params: { directory: "?", got: "?", branch: "add-cart" },
      detail: null,
    });
    assert.deepEqual(f.archived, ["ws-1"]);
  });
  test("归档也失败：说清要到侧栏里归档", async () => {
    const f = fake({ refs: { [ROOT]: ["refs/heads/main"] }, heads: { "/paseo/worktrees/h/add-cart": "main" } });
    f.deps.archive = async () => {
      throw new Error("守护进程没回");
    };
    assert.deepEqual(await openStepWorkspace(f.deps, input()), {
      code: "worktree-wrong-branch-unarchived",
      params: { directory: "/paseo/worktrees/h/add-cart", got: "main", branch: "add-cart" },
      detail: "守护进程没回",
    });
  });
  test("分支检出在共用检出里：不建，叫先切回主干", async () => {
    const f = fake({ trees: { [ROOT]: [{ path: ROOT, branch: "add-cart" }] } });
    assert.deepEqual(await openStepWorkspace(f.deps, input()), {
      code: "branch-in-shared-checkout",
      params: { branch: "add-cart", path: ROOT },
      detail: null,
    });
    assert.deepEqual(f.created, []);
  });
});

describe("别处已有这一步的工作副本（接手出错的步）", () => {
  const trees = { [ROOT]: [{ path: ROOT, branch: "main" }, { path: "/tmp/pgcache/shop-add-cart", branch: "add-cart" }] };
  test("没有工作区绑着：建一个绑那个目录的（挂在项目下），不另开副本", async () => {
    const f = fake({ trees, heads: { "/tmp/pgcache/shop-add-cart": "add-cart" }, madeAt: (s) => (s.kind === "directory" ? s.path : null) });
    const out = await openStepWorkspace(f.deps, input());
    assert.deepEqual(f.created[0]!.source, { kind: "directory", path: "/tmp/pgcache/shop-add-cart", projectId: "proj-shop" });
    assert.equal((out as { created: boolean }).created, true);
    assert.equal((out as { kept: boolean }).kept, false);
  });
  test("已经有工作区绑着（同一目录换个写法也认）：接着用它，不新建；读回不对也不归档它", async () => {
    const workspaces = [{ id: "ws-old", directory: "/private/tmp/pgcache/shop-add-cart" }];
    const f = fake({ trees, workspaces, heads: { "/private/tmp/pgcache/shop-add-cart": "add-cart" } });
    const out = await openStepWorkspace(f.deps, input());
    assert.deepEqual(f.created, []);
    assert.deepEqual(out, {
      workspace: { id: "ws-old", directory: "/private/tmp/pgcache/shop-add-cart" },
      created: false,
      directory: "/private/tmp/pgcache/shop-add-cart",
      kept: false,
      main: { repo: "shop", branch: "add-cart", shared: ROOT },
      made: null,
    });
    const g = fake({ trees, workspaces, heads: { "/private/tmp/pgcache/shop-add-cart": "other" } });
    assert.deepEqual(await openStepWorkspace(g.deps, input()), {
      code: "worktree-wrong-branch",
      params: { directory: "/private/tmp/pgcache/shop-add-cart", got: "other", branch: "add-cart" },
      detail: null,
    });
    assert.deepEqual(g.archived, []);
  });
});

describe("挂在哪个项目下", () => {
  test("从子仓库开工作副本时用项目根的编号", async () => {
    const f = fake({});
    const opened = await openStepWorkspace(f.deps, input({ branches: [{ repo: "ops", branch: "add-cart" }] }));
    assert.ok(opened && !("code" in opened));
    assert.deepEqual(f.created[0]!.source, {
      kind: "worktree",
      cwd: `${ROOT}/ops`,
      projectId: "proj-shop",
      action: "branch-off",
      branchName: "add-cart",
      worktreeSlug: "add-cart",
      baseBranch: "origin/main",
    });
  });
  test("Paseo 里的项目根写法不同（/tmp 和 /private/tmp）也对得上", async () => {
    const f = fake({ projects: [{ projectId: "p-tmp", projectRootPath: "/private/tmp/shop" }] });
    await openStepWorkspace(f.deps, input({ root: "/tmp/shop", repos: [{ name: "shop", path: "/tmp/shop" }] }));
    assert.equal((f.created[0]!.source as { projectId: string }).projectId, "p-tmp");
    assert.deepEqual(f.opened, []);
  });
  test("Paseo 里还没有这个项目：打开项目根让它建一个", async () => {
    const f = fake({ projects: [] });
    await openStepWorkspace(f.deps, input());
    assert.deepEqual(f.opened, [ROOT]);
    assert.equal((f.created[0]!.source as { projectId: string }).projectId, "proj-new");
  });
});

describe("会话没起来时删这一趟分出来的分支（dropMadeBranch）", () => {
  const made = { shared: ROOT, branch: "add-cart", sha: "base1" };
  /** heads 是共用检出里各分支指向的提交；checkedOut 的分支 git branch -D 会拒。 */
  function repo(heads: Record<string, string>, checkedOut: string[] = []) {
    const calls: string[] = [];
    const git: Git = async (cwd, args) => {
      calls.push(`${cwd} ${args.join(" ")}`);
      if (args[0] === "rev-parse") {
        const name = args.at(-1)!.replace("refs/heads/", "");
        return name in heads ? { ok: true, stdout: `${heads[name]}\n` } : { ok: false, stdout: "" };
      }
      if (args[0] === "branch" && args[1] === "-D") {
        if (checkedOut.includes(args[2]!)) return { ok: false, stdout: "" };
        delete heads[args[2]!];
        return { ok: true, stdout: "" };
      }
      throw new Error(`没想到的 git ${args.join(" ")}`);
    };
    return { git, heads, calls };
  }
  test("还停在分出来那一笔：在共用检出里删掉", async () => {
    const r = repo({ main: "base1", "add-cart": "base1" });
    assert.equal(await dropMadeBranch(r.git, made), null);
    assert.deepEqual(Object.keys(r.heads), ["main"]);
    assert.ok(r.calls.every((c) => c.startsWith(`${ROOT} `)));
  });
  test("已经没了：不算错", async () => {
    assert.equal(await dropMadeBranch(repo({ main: "base1" }).git, made), null);
  });
  test("有了新提交：不删，说出来", async () => {
    const r = repo({ "add-cart": "c2" });
    assert.deepEqual(await dropMadeBranch(r.git, made), { branch: "add-cart", why: "moved" });
    assert.ok("add-cart" in r.heads);
  });
  test("还检出在哪份副本里（归档没删掉副本）：git 拒了，说没删掉", async () => {
    const r = repo({ "add-cart": "base1" }, ["add-cart"]);
    assert.deepEqual(await dropMadeBranch(r.git, made), { branch: "add-cart", why: "failed" });
  });
});
