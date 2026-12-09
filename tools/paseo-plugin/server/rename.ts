// Paseo 里项目的显示名改成看板上的名字：按真实路径对上（托管项目的项目根是索引里记的主仓库共用检出），名字不一样才改。
// SDK 里没有改名，调命令行；后台定时跑，拿不到 SDK 的项目列表，也用命令行（它给 projectId、name、path）。
import { realpath } from "node:fs/promises";
import { execCommand } from "@getpaseo/plugin/server";
import { findPaseoCli } from "./paseo-cli";
import { portfolio } from "./projects";

const EVERY_MS = 10 * 60_000;

interface PaseoProject {
  projectId: string;
  name: string;
  path: string;
}

async function paseo(cli: string, args: string[]): Promise<string> {
  const { stdout } = await execCommand(cli, args, { timeout: 30_000, env: process.env });
  return stdout;
}

export async function renameProjects(): Promise<void> {
  try {
    const cli = await findPaseoCli();
    if (!cli) return;
    const real = (path: string) => realpath(path).catch(() => path);
    const wanted = new Map(
      await Promise.all((await portfolio()).map(async (project) => [await real(project.root), project.name] as const)),
    );
    const projects = JSON.parse(await paseo(cli, ["project", "ls", "--json"])) as PaseoProject[];
    for (const project of projects) {
      const name = wanted.get(await real(project.path));
      if (!name || name === project.name) continue;
      await paseo(cli, ["project", "rename", project.projectId, name]);
      console.log(`[board] renamed project ${project.name} → ${name} (${project.path})`);
    }
  } catch (caught) {
    console.error(`[board] renaming projects failed: ${caught instanceof Error ? caught.message : String(caught)}`);
  }
}

export function startRenaming(): () => void {
  void renameProjects();
  const timer = setInterval(() => void renameProjects(), EVERY_MS);
  return () => clearInterval(timer);
}
