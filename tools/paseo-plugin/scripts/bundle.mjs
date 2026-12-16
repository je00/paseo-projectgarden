import { copyFileSync, cpSync, rmSync, statSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import bundleInfo from "../shared/toolchain-bundle.json" with { type: "json" };

const plugin = fileURLToPath(new URL("../", import.meta.url));
const root = resolve(plugin, "../..");
const bundled = join(plugin, "bundled");
const license = join(plugin, "LICENSE");
const action = process.argv[2];

function clean() {
  rmSync(bundled, { recursive: true, force: true });
  rmSync(license, { force: true });
}

if (action !== "sync" && action !== "clean") throw new Error("Expected bundle action: sync or clean.");
clean();
if (action === "sync") {
  try {
    cpSync(join(root, "tools", "pgtool", "src", "pgtool"), join(bundled, "pgtool"), {
      recursive: true,
      filter: (path) => basename(path) !== "__pycache__" && !/\.py[co]$/.test(path),
    });
    for (const skill of bundleInfo.skills) {
      const source = join(root, "plugins", "projectgarden", "skills", skill);
      const entry = statSync(join(source, "SKILL.md"), { throwIfNoEntry: false });
      if (!entry?.isFile() || !entry.size) throw new Error(`Missing or empty skill: ${skill}/SKILL.md`);
      cpSync(source, join(bundled, "skills", skill), { recursive: true });
    }
    copyFileSync(join(root, "LICENSE"), license);
  } catch (error) {
    clean();
    throw error;
  }
}
