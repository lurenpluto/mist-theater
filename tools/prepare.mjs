import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
const tool = "/opt/buckyos/libexec/buckyos-tool";
const root = join(tool, "dist");
const version = JSON.parse(readFileSync(join(tool, "package.json"), "utf8")).version;
mkdirSync(".local", { recursive: true });
const stage = mkdtempSync(".local/stage-");
const sdk = join(stage, "sdk");
cpSync("app", stage, {
  recursive: true,
  filter: (path) => !path.split("/").some((part) => part.startsWith(".") || part === "sdk"),
});
for (const entry of ["node.mjs", "xllm.mjs"]) {
  const graph = JSON.parse(
    execFileSync(join(tool, "runtime/deno"), ["info", "--no-config", "--json", join(root, entry)], {
      encoding: "utf8",
      maxBuffer: 8000000,
    }),
  );
  for (const mod of graph.modules) {
    if (mod.specifier.startsWith("node:")) continue;
    if (mod.error) throw Error(mod.error);
    const path = relative(root, fileURLToPath(mod.specifier));
    if (path.startsWith("..") || !path.endsWith(".mjs")) throw Error("SDK 分发文件异常");
    const target = resolve(sdk, path);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(join(root, path), target);
  }
}
for (const name of ["LICENSE", "NOTICE"]) copyFileSync(join(tool, name), join(sdk, name));
writeFileSync(join(sdk, "version.json"), JSON.stringify({ version }) + "\n");
if (existsSync(".local/package")) renameSync(".local/package", stage + "-previous");
renameSync(stage, ".local/package");
console.log("已准备脚本包 · BuckyOS SDK", version);
