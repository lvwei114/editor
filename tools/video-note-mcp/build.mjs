import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import AdmZip from "adm-zip";

const root = await realpath(fileURLToPath(new URL(".", import.meta.url)));
const require = createRequire(import.meta.url);
const manifest = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
const { name, version, private: privatePackage, type, bin, engines, license, files, dependencies } =
  manifest;
const runtimeManifest = {
  name,
  version,
  private: privatePackage,
  type,
  bin,
  engines,
  license,
  files,
  dependencies,
};

async function localDirectory(name) {
  const directory = join(root, name);
  await mkdir(directory, { recursive: true });
  if ((await realpath(directory)) !== directory) {
    throw new Error(`打包目录不能重定向到其他位置：${directory}`);
  }
  return directory;
}

const temporaryRoot = await localDirectory(".tmp");
const output = await localDirectory("dist-package");
const staging = await mkdtemp(join(temporaryRoot, "package-"));
if ((await realpath(staging)) !== staging) throw new Error(`打包暂存目录位置异常：${staging}`);
try {
  // Build into an empty directory so deleted modules cannot leak from an old dist.
  const dist = join(staging, "dist");
  const tsc = join(dirname(require.resolve("typescript/package.json")), "bin", "tsc");
  execFileSync(process.execPath, [tsc, "-p", "tsconfig.build.json", "--outDir", dist], {
    cwd: root,
    stdio: "inherit",
  });

  const zip = new AdmZip();
  for (const entry of files) {
    if (entry.endsWith("/")) {
      zip.addLocalFolder(entry === "dist/" ? dist : join(root, entry), `${name}/${entry}`);
    } else {
      zip.addLocalFile(join(root, entry), dirname(`${name}/${entry}`));
    }
  }
  zip.addFile(`${name}/package.json`, Buffer.from(`${JSON.stringify(runtimeManifest, null, 2)}\n`));

  const filename = `${name}-${version}.zip`;
  const stagedZip = join(staging, filename);
  const archive = join(output, filename);
  zip.writeZip(stagedZip);
  await rename(stagedZip, archive);
  console.log(archive);
} finally {
  await rm(staging, { recursive: true, force: true });
}
