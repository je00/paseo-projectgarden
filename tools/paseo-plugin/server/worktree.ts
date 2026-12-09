// 做一步、接手一步的工作区：让 Paseo 开这一步主仓库的工作副本（分支就是这一步的分支），会话起在里面，
// 在 Paseo 的改动栏里看得到它正在改什么。pg take、pg start 认领别处开的副本（spec「范围和领活」）。
// 只收数据和几个注入的函数，测试直接调（tests/worktree.test.mts）；所以这里只许 import type 和 shared/problem。
// 出错回代号加参数（shared/problem.ts），界面按词典出字；Paseo、git 报的原话放 detail。
import { type Problem, problem } from "../shared/problem";

/** 项目配置里的一个仓库：名字和共用检出的绝对路径。 */
export interface Repo {
  name: string;
  path: string;
}

export interface StepBranch {
  repo: string;
  branch: string;
}

/** 开工作副本的那个分支，带它仓库的共用检出。 */
export interface MainBranch extends StepBranch {
  shared: string;
}

/**
 * 一步只开一个仓库的工作副本（规划 11-29 定的第一版）：项目的主仓库（repos 第一项）在这一步里就用它，
 * 不在就用这一步的第一个分支；别的仓库照旧由 pg take 开在 pg 的目录下。
 */
export function mainBranchOf(branches: StepBranch[], repos: Repo[]): MainBranch | Problem {
  if (!branches.length) return problem("step-no-branches");
  const pick = branches.find((b) => b.repo === repos[0]?.name) ?? branches[0]!;
  const repo = repos.find((r) => r.name === pick.repo);
  if (!repo) return problem("repo-not-configured", { repo: pick.repo });
  return { ...pick, shared: repo.path };
}

/** 分支现在在哪：别处已有工作副本、只有本地分支、只在远端、都没有。 */
type Where = { kind: "worktree"; path: string } | { kind: "local" } | { kind: "remote" } | { kind: "none"; baseBranch: string };

/** git worktree list --porcelain 里检出着这个分支的那份（第一份是共用检出自己）。 */
export function checkedOutAt(porcelain: string, branch: string): { path: string; shared: boolean } | null {
  const blocks = porcelain.split(/\n\s*\n/).filter((b) => b.trim());
  for (const [i, block] of blocks.entries()) {
    const lines = block.split("\n");
    const path = lines.find((l) => l.startsWith("worktree "))?.slice("worktree ".length);
    if (path && lines.includes(`branch refs/heads/${branch}`)) return { path, shared: i === 0 };
  }
  return null;
}

export type WorkspaceSource =
  | { kind: "directory"; path: string; projectId: string }
  | {
      kind: "worktree";
      cwd: string;
      projectId: string;
      action: "branch-off";
      branchName: string;
      worktreeSlug: string;
      baseBranch: string;
    }
  | { kind: "worktree"; cwd: string; projectId: string; action: "checkout"; refName: string; worktreeSlug: string };

/**
 * 建工作区的来源。分支本地、远端都没有：从可用的主干分出来；有：接着它开（Paseo 遇到本地已有的同名分支
 * 不报错，悄悄开成 <名>-1，所以得先查）；别处已经有它的工作副本：工作区绑那个目录。
 */
function sourceFor(main: MainBranch, where: Where, projectId: string, slug: string): WorkspaceSource {
  if (where.kind === "worktree") return { kind: "directory", path: where.path, projectId };
  if (where.kind === "none")
    return {
      kind: "worktree",
      cwd: main.shared,
      projectId,
      action: "branch-off",
      branchName: main.branch,
      worktreeSlug: slug,
      baseBranch: where.baseBranch,
    };
  return { kind: "worktree", cwd: main.shared, projectId, action: "checkout", refName: main.branch, worktreeSlug: slug };
}

export interface Git {
  /** 在 cwd 跑一条 git，退出码不是 0 时 ok 为假。 */
  (cwd: string, args: string[]): Promise<{ ok: boolean; stdout: string }>;
}

export interface WorkspaceLike {
  id: string;
  directory: string | null;
}

export interface Deps {
  git: Git;
  /** 同一目录的不同写法（/tmp 和 /private/tmp）比之前先换成真实路径；没有这个目录原样返回。 */
  realpath(path: string): Promise<string>;
  /** Paseo 里的项目：编号和根目录。 */
  projects(): Promise<{ projectId: string; projectRootPath: string }[]>;
  /** Paseo 里还没有这个项目：打开项目根让它建一个，返回编号。 */
  openProject(root: string): Promise<string | null>;
  /** 没归档的工作区：编号和目录。 */
  workspaces(projectId: string): Promise<{ id: string; directory: string | null }[]>;
  create(source: WorkspaceSource, title: string): Promise<WorkspaceLike>;
  ref(id: string, directory: string): WorkspaceLike;
  archive(id: string): Promise<void>;
}

export interface Opened {
  workspace: WorkspaceLike;
  /** 这一趟新建的：后面建会话失败要归档它。接着用的旧工作区不归档（Paseo 开的副本归档就删了）。 */
  created: boolean;
  /** 会话起在哪：这一步主仓库的工作副本。 */
  directory: string;
  /** 副本是 Paseo 这一趟开的：不在 pg 的目录下，pg land 合完留着，归档工作区时删。绑过去的别处的副本不算。 */
  kept: boolean;
  main: MainBranch;
  /** 分支是这一趟从主干分出来的：建时停在哪一笔。会话没起来要连分支一起删；原来就有的分支是 null。 */
  made: MadeBranch | null;
}

export interface MadeBranch {
  shared: string;
  branch: string;
  sha: string;
}

/**
 * 删掉这一趟新分出来的分支：归档 Paseo 开的工作区只删副本、不删分支，分支留着这一步就一直算已开工
 * （spec「步的状态」：登记的分支有一个有就是进行中）。分支有了新提交、或者正检出在哪份副本里（git branch -D 会拒）的不删。
 * 删了或者本来就没了返回 null；没删返回留下的分支名和为什么：moved 有了新提交，failed git 没删掉。
 */
export interface LeftBranch {
  branch: string;
  why: "moved" | "failed";
}

export async function dropMadeBranch(git: Git, made: MadeBranch): Promise<LeftBranch | null> {
  const now = await git(made.shared, ["rev-parse", "--verify", "-q", `refs/heads/${made.branch}`]);
  if (!now.ok) return null;
  if (now.stdout.trim() !== made.sha) return { branch: made.branch, why: "moved" };
  return (await git(made.shared, ["branch", "-D", made.branch])).ok ? null : { branch: made.branch, why: "failed" };
}

async function locate(git: Git, main: MainBranch, base: string): Promise<Where | Problem> {
  const list = await git(main.shared, ["worktree", "list", "--porcelain"]);
  if (!list.ok) return problem("not-git-repo", { path: main.shared });
  const at = checkedOutAt(list.stdout, main.branch);
  if (at?.shared) return problem("branch-in-shared-checkout", { branch: main.branch, path: at.path });
  if (at) return { kind: "worktree", path: at.path };
  const has = async (ref: string) => (await git(main.shared, ["rev-parse", "--verify", "-q", ref])).ok;
  if (await has(`refs/heads/${main.branch}`)) return { kind: "local" };
  if (await has(`refs/remotes/origin/${main.branch}`)) return { kind: "remote" };
  if (await has(`refs/remotes/origin/${base}`)) return { kind: "none", baseBranch: `origin/${base}` };
  if (await has(`refs/heads/${base}`)) return { kind: "none", baseBranch: base };
  return await has("HEAD^{commit}") ? problem("worktree-base-missing", { base }) : problem("zero_commit");
}

async function projectIdOf(deps: Deps, root: string): Promise<string | null> {
  const want = await deps.realpath(root);
  for (const p of await deps.projects()) {
    if (p.projectRootPath === root || (await deps.realpath(p.projectRootPath)) === want) return p.projectId;
  }
  return deps.openProject(root);
}

/**
 * 开这一步的工作区：查分支在哪、找项目编号、建（或接着用）工作区，再读回目录里检出的是不是这个分支。
 * 读回对不上的，这一趟新建的归档掉。出错返回代号（Problem）；Paseo 不开副本的步（paseoOpens）返回 null。
 */
export async function openStepWorkspace(
  deps: Deps,
  input: { root: string; branches: StepBranch[]; repos: Repo[]; slug: string; base: string; title: string },
): Promise<Opened | Problem> {
  const main = mainBranchOf(input.branches, input.repos);
  if ("code" in main) return main;
  const where = await locate(deps.git, main, input.base);
  if ("code" in where) return where;
  const projectId = await projectIdOf(deps, input.root);
  if (!projectId) return problem("paseo-project-missing", { root: input.root });

  let workspace: WorkspaceLike | null = null;
  let created = true;
  if (where.kind === "worktree") {
    // 已有工作副本（接手出错的步）：它已经有工作区就接着用，会话跟原来的在同一行
    const path = await deps.realpath(where.path);
    for (const w of await deps.workspaces(projectId)) {
      if (w.directory && (await deps.realpath(w.directory)) === path) {
        workspace = deps.ref(w.id, w.directory);
        created = false;
        break;
      }
    }
  }
  workspace ??= await deps.create(sourceFor(main, where, projectId, input.slug), input.title);
  const kept = where.kind !== "worktree";

  const directory = workspace.directory;
  const head = directory ? await deps.git(directory, ["symbolic-ref", "-q", "--short", "HEAD"]) : null;
  const got = head?.ok ? head.stdout.trim() : null;
  if (!directory || got !== main.branch) {
    // 没有目录、读不到分支的写 ?（界面照原样露出来）
    const params = { directory: directory ?? "?", got: got ?? "?", branch: main.branch };
    if (!created) return problem("worktree-wrong-branch", params);
    return deps.archive(workspace.id).then(
      () => problem("worktree-wrong-branch-archived", params),
      (caught: unknown) =>
        problem("worktree-wrong-branch-unarchived", params, caught instanceof Error ? caught.message : String(caught)),
    );
  }
  let made: MadeBranch | null = null;
  if (where.kind === "none") {
    const sha = await deps.git(directory, ["rev-parse", "HEAD"]);
    if (sha.ok) made = { shared: main.shared, branch: main.branch, sha: sha.stdout.trim() };
  }
  return { workspace, created, directory, kept, main, made };
}
