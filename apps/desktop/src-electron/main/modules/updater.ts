import { app, ipcMain } from "electron";
import { join } from "node:path";
import fsExtra from "fs-extra/esm";
import log from "electron-log";
import type { Module } from "../types/module";
import PathUtil from "../utils/PathUtil";

export interface ReleaseNote {
  version: string;
  note: string;
}

export interface UpdateCheckPayload {
  available: boolean;
  currentVersion: string;
  version: string | null;
  releaseDate: string | null;
  fallbackUrl: string | null;
  releaseNotes: ReleaseNote[];
}

export interface VersionChangePayload {
  /** 上次启动的版本；首次安装或无变化时为 null */
  previousVersion: string | null;
  currentVersion: string;
}

const VERSION_STATE_FILE = "version-state.json";

/**
 * 读出上次启动的版本并记录本次版本。
 */
async function recordLaunchVersion(currentVersion: string): Promise<string | null> {
  const appDir = PathUtil.getAppDir();
  const stateFile = join(appDir, VERSION_STATE_FILE);
  let previousVersion: string | null = null;
  try {
    const state = await fsExtra.readJson(stateFile);
    previousVersion = typeof state?.lastVersion === "string" ? state.lastVersion : null;
  } catch {
    // 状态文件缺失或损坏视为首次记录
  }
  if (previousVersion !== currentVersion) {
    await fsExtra.outputJson(stateFile, { lastVersion: currentVersion });
  }
  return previousVersion === currentVersion ? null : previousVersion;
}

class UpdaterModule implements Module {
  name = "updater";

  async init(): Promise<void> {
    const currentVersion = app.getVersion();
    let previousVersion: string | null = null;
    try {
      previousVersion = await recordLaunchVersion(currentVersion);
    } catch (error) {
      log.error("updater record launch version failed:", error);
    }

    // 定制版不接入上游更新源，保留渲染端的 IPC 契约。
    ipcMain.handle("updater:check", (): UpdateCheckPayload => ({
      available: false,
      currentVersion,
      version: null,
      releaseDate: null,
      fallbackUrl: null,
      releaseNotes: [],
    }));
    ipcMain.handle("updater:download", (): { started: boolean } => ({ started: false }));
    ipcMain.handle("updater:install", () => undefined);

    // 只交付一次：渲染端重载不重复提示。
    ipcMain.handle("updater:take-version-change", (): VersionChangePayload => {
      const change = { previousVersion, currentVersion };
      previousVersion = null;
      return change;
    });

    log.info("UpdaterModule initialized");
  }
}

export default new UpdaterModule();
