// @vitest-environment node
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { build } from "esbuild";
import { expect, it } from "vitest";

it.skipIf(process.platform !== "darwin" && process.platform !== "win32")(
  "定制版的更新 IPC 不启动更新，仍记录并只交付一次版本变化",
  async () => {
    const root = await mkdtemp(join(tmpdir(), "tau-updater-"));
    const stateFile = join(root, ".editor", "version-state.json");
    const fixture = join(root, "main.cjs");
    const preload = join(root, "preload.cjs");
    const previousVersion = "0.60.0";
    const stubs: Record<string, string> = {
      "electron-log": "export default { info(){}, error(){} };",
      "electron-updater": `function disabled(){ throw Error('定制版不应调用上游更新器'); }
        export default { autoUpdater: {
          on(){}, checkForUpdates: disabled, downloadUpdate: disabled, quitAndInstall: disabled
        } };`,
    };
    try {
      await mkdir(join(root, ".editor"));
      await writeFile(stateFile, JSON.stringify({ lastVersion: previousVersion }));
      await writeFile(
        preload,
        `const {contextBridge,ipcRenderer} = require('electron');
      contextBridge.exposeInMainWorld('updater', {
        check: () => ipcRenderer.invoke('updater:check'),
        download: () => ipcRenderer.invoke('updater:download'),
        install: () => ipcRenderer.invoke('updater:install'),
        takeVersionChange: () => ipcRenderer.invoke('updater:take-version-change'),
      });`
      );
      await build({
        stdin: {
          resolveDir: resolve(import.meta.dirname, ".."),
          contents: `
        const {app,BrowserWindow} = require('electron');
        const {readFileSync} = require('node:fs');
        const assert = require('node:assert/strict');
        const updater = require('./modules/updater').default;
        Object.defineProperty(app, 'isPackaged', {get:()=>true});
        app.setPath('userData', ${JSON.stringify(join(root, "profile"))});
        app.whenReady().then(async () => {
          await updater.init();
          const currentVersion = app.getVersion();
          const win = new BrowserWindow({show:false, webPreferences:{preload:${JSON.stringify(preload)}}});
          await win.loadURL('data:text/html,<title>Updater IPC</title>');
          const invoke = method => win.webContents.executeJavaScript('window.updater.' + method + '()');
          assert.deepEqual(await invoke('check'), {
            available: false, currentVersion, version: null, releaseDate: null,
            fallbackUrl: null, releaseNotes: [],
          });
          assert.deepEqual(await invoke('download'), {started:false});
          await invoke('install');
          assert.equal(win.isDestroyed(), false);
          assert.deepEqual(await invoke('takeVersionChange'), {
            previousVersion: ${JSON.stringify(previousVersion)}, currentVersion,
          });
          assert.deepEqual(await invoke('takeVersionChange'), {previousVersion:null, currentVersion});
          const state = JSON.parse(readFileSync(${JSON.stringify(stateFile)}, 'utf8'));
          assert.equal(state.lastVersion, currentVersion);
          app.exit(0);
        }).catch(error=>{console.error(error);app.exit(2);});
      `,
        },
        bundle: true,
        platform: "node",
        format: "cjs",
        outfile: fixture,
        external: ["electron"],
        plugins: [
          {
            name: "isolated-updater-services",
            setup(builder) {
              builder.onResolve({ filter: /^(electron-log|electron-updater)$/ }, args => ({
                path: args.path,
                namespace: "fixture-service",
              }));
              builder.onLoad({ filter: /.*/, namespace: "fixture-service" }, args => ({
                contents: stubs[args.path],
                loader: "js",
              }));
            },
          },
        ],
      });
      const executable = createRequire(import.meta.url)("electron") as string;
      const env: NodeJS.ProcessEnv = { ...process.env, HOME: root };
      delete env.ELECTRON_RUN_AS_NODE;
      const result = await new Promise<{ code: number | null; logs: string }>(
        (resolveResult, reject) => {
          const child = spawn(executable, [fixture], { env, stdio: ["ignore", "pipe", "pipe"] });
          let logs = "";
          child.stdout.on("data", chunk => {
            logs += chunk;
          });
          child.stderr.on("data", chunk => {
            logs += chunk;
          });
          const timer = setTimeout(() => {
            child.kill("SIGKILL");
            reject(new Error(`隔离 Electron 未退出：${logs}`));
          }, 20000);
          child.on("error", error => {
            clearTimeout(timer);
            reject(error);
          });
          child.on("close", code => {
            clearTimeout(timer);
            resolveResult({ code, logs });
          });
        }
      );
      expect(result.code, result.logs).toBe(0);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
  30000
);
