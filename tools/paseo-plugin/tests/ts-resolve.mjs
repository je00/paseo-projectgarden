// 插件源码里互相 import 不写后缀（Paseo 打包时补）；测试用 node 直接跑 .ts，node 不补，这里补上 .ts。
// package.json 的 test 用 --import 先装它；node --test 给每个测试文件起的子进程也带着它。
import { existsSync } from "node:fs";
import { enableCompileCache, registerHooks } from "node:module";
import { userInfo } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// 去类型和编译的结果落盘：每个测试文件一个子进程，不缓存时每个都把要用的源码从头去类型、编译一遍，
// 约占整套 CPU 秒的四成。按源码内容校验，改了自动失效。目录跟 pgenv.mts 的字节码放一处（PGTOOL_TEST_CACHE），
// 取真实家目录，不跟着测试换掉的 HOME 走。
enableCompileCache(join(process.env.PGTOOL_TEST_CACHE || join(userInfo().homedir, ".cache", "projectgarden"), "tests-node-compile"));

const plugin = new URL("../", import.meta.url).href;

registerHooks({
  resolve(specifier, context, next) {
    if (/^\.\.?\//.test(specifier) && !/\.[cm]?[jt]sx?$/.test(specifier) && context.parentURL) {
      const url = new URL(`${specifier}.ts`, context.parentURL);
      if (existsSync(fileURLToPath(url))) specifier = url.href;
    }
    const resolved = next(specifier, context);
    // 插件源码用 ESM，直接告诉 Node，省掉每个测试子进程为 .ts 文件做的模块语法探测。
    if (resolved.format == null && resolved.url.startsWith(plugin) &&
        /^(client|server|shared)\/.*\.ts$/.test(resolved.url.slice(plugin.length))) {
      resolved.format = "module-typescript";
    }
    return resolved;
  },
});
