import { RemoteVideoFailure, type RemoteVideoResponse } from "../../../shared/remote-video-failure";
import type { MediaProgressSemantic } from "../../../shared/media-progress";
import { ipcMain } from "electron";
import path from "node:path";
import fs from "node:fs/promises";
import crypto from "node:crypto";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import log from "electron-log";
import fetch from "node-fetch";
import PathUtil from "../utils/PathUtil";
import { libraryExecution, libraryRemoteMap } from "../services/library-storage/host";
import { resourceContextForLocation } from "../services/library-storage/resource-context";
import { libraryRequestHandler } from "../services/library-storage/request";
import { resolveLibraryResourcePath } from "@tau/shared/resource-path";
const registerLibraryHandler: typeof ipcMain.handle = (channel, handler) =>
  ipcMain.handle(channel, libraryRequestHandler(handler));

interface RemoteVideoCacheEntry {
  id: string;
  url: string;
  localPath: string;
  fileName: string;
  fileSize: number;
  title?: string;
  createdAt: string;
  lastAccessed: string;
}

interface RemoteVideoCacheConfig {
  entries: Record<string, RemoteVideoCacheEntry>;
}

interface RemoteVideoProgress extends MediaProgressSemantic {
  stage: "downloading" | "completed" | "error";
  progress: number;
  message: string;
  downloaded?: number;
  total?: number;
}

let requestCounter = 0;

const CACHE_FILE = "remote-video-cache.json";
const REMOTE_VIDEO_CACHE_DIR = "remote-video-cache";

const getCacheFilePath = () => path.join(libraryExecution.paths().location.root, CACHE_FILE);

async function readCacheConfig(): Promise<RemoteVideoCacheConfig> {
  const filePath = getCacheFilePath();
  try {
    const text = await fs.readFile(filePath, "utf-8");
    const data = JSON.parse(text) as RemoteVideoCacheConfig;
    if (!data.entries) {
      return { entries: {} };
    }
    return data;
  } catch {
    return { entries: {} };
  }
}

async function writeCacheConfig(config: RemoteVideoCacheConfig) {
  const filePath = getCacheFilePath();
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, JSON.stringify(config, null, 2));
}

const resolveLocalPath = (target: string) => {
  const location = libraryExecution.paths().location;
  return resolveLibraryResourcePath(target, {
    directory: location.root,
    home: PathUtil.getHomeDir(),
    locationId: location.locationId,
    historicalDirectories: location.historicalRoots,
  });
};

const keyOf = (url: string) => crypto.createHash("md5").update(url).digest("hex");

const removeRemoteResourceMapping = (url: string, filename: string) =>
  libraryRemoteMap.forget(
    resourceContextForLocation(libraryExecution.paths().location),
    url,
    filename,
    () => {
      libraryExecution.paths();
    }
  );

async function ensureEntry(entry: RemoteVideoCacheEntry): Promise<RemoteVideoCacheEntry | null> {
  try {
    entry.localPath = path.resolve(resolveLocalPath(entry.localPath));
    await assertVideoFile(entry.localPath);
    return entry;
  } catch (error) {
    if (error instanceof RemoteVideoFailure)
      log.warn("[RemoteVideoCache] 忽略无效的视频缓存", { id: entry.id });
    return null;
  }
}

async function assertVideoFile(filename: string): Promise<void> {
  const file = await fs.open(filename, "r");
  try {
    const buffer = Buffer.alloc(1024);
    const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
    const head = buffer.subarray(0, bytesRead).toString("utf8").trimStart();
    if (!bytesRead || /^(?:<!doctype\s+html\b|<(?:html|head|body)\b)/i.test(head))
      throw new RemoteVideoFailure("not-video");
  } finally {
    await file.close();
  }
}

async function getCacheDir(): Promise<string> {
  const editorDir = libraryExecution.paths().location.root;
  const cacheDir = path.join(editorDir, REMOTE_VIDEO_CACHE_DIR);

  try {
    await fs.access(cacheDir);
  } catch {
    await fs.mkdir(cacheDir, { recursive: true });
  }

  return cacheDir;
}

function getFileExtension(url: string): string {
  let pathname = url;
  try {
    const urlObj = new URL(url);
    pathname = urlObj.pathname;
  } catch {
    // 不是合法 URL 时按普通路径处理
  }

  const normalized = pathname.replace(/\\/g, "/");
  const lastSegment = normalized.split("/").pop() || normalized;
  const dotIndex = lastSegment.lastIndexOf(".");
  if (dotIndex === -1 || dotIndex === lastSegment.length - 1) {
    return "";
  }
  return lastSegment.slice(dotIndex + 1);
}

async function downloadFileWithProgress(
  url: string,
  outputPath: string,
  report?: (progress: RemoteVideoProgress) => void,
  signal?: AbortSignal
): Promise<number> {
  const response = await fetch(url, {
    signal,
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36",
    },
  });

  if (!response.ok) {
    throw new RemoteVideoFailure("http", { status: response.status });
  }

  const contentType = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (
    !response.body ||
    ["text/html", "application/xhtml+xml", "application/json"].includes(contentType ?? "")
  ) {
    if (response.body instanceof Readable) response.body.destroy();
    throw new RemoteVideoFailure("not-video");
  }

  const totalSize = parseInt(response.headers.get("content-length") || "0");
  let downloadedSize = 0;

  const fileHandle = await fs.open(outputPath, "w");
  await pipeline(
    response.body,
    new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        downloadedSize += chunk.length;
        if (report) {
          const percent = totalSize > 0 ? (downloadedSize / totalSize) * 100 : 0;
          report({
            stage: "downloading",
            progress: percent,
            message: `Downloading video... ${percent.toFixed(1)}%`,
            code: "video.remote.downloading",
            params: { percent },
            downloaded: downloadedSize,
            total: totalSize,
          });
        }
        callback(null, chunk);
      },
    }),
    fileHandle.createWriteStream(),
    { signal }
  );
  await assertVideoFile(outputPath);
  return downloadedSize;
}

export async function cacheRemoteVideo(
  url: string,
  {
    fileName,
    signal,
    onProgress: report,
  }: {
    fileName?: string;
    signal?: AbortSignal;
    onProgress?: (progress: RemoteVideoProgress) => void;
  } = {}
): Promise<{ localPath: string; fileSize: number; cached: boolean }> {
  signal?.throwIfAborted();
  const id = keyOf(url);
  const cached = await findCachedVideo(id, true, signal);
  if (cached) return cached;
  signal?.throwIfAborted();

  const cacheDir = await getCacheDir();
  const ext = getFileExtension(url) || "mp4";
  const outputFileName = `${id}.${ext}`;
  const outputPath = path.join(cacheDir, outputFileName);
  const partialPath = `${outputPath}.${crypto.randomUUID()}.part`;

  try {
    log.info(`[RemoteVideoCache] Starting download: ${id}`);

    if (report) {
      report({
        stage: "downloading",
        progress: 0,
        message: "Starting video download...",
        code: "video.remote.start",
        downloaded: 0,
        total: 0,
      });
    }

    const fileSize = await downloadFileWithProgress(url, partialPath, report, signal);
    signal?.throwIfAborted();
    const result = await publishDownload(
      partialPath,
      outputPath,
      { id, url, fileName, outputFileName, fileSize },
      signal
    );

    log.info(`[RemoteVideoCache] Download completed: ${outputPath}`);

    if (report) {
      report({
        stage: "completed",
        progress: 100,
        message: `Download completed (${(fileSize / 1024 / 1024).toFixed(2)}MB)`,
        code: "video.remote.completed",
        params: { fileSize },
        downloaded: fileSize,
        total: fileSize,
      });
    }

    return result;
  } catch (error) {
    signal?.throwIfAborted();
    if (report) {
      report({
        stage: "error",
        progress: 0,
        message: `Download failed: ${error instanceof Error ? error.message : String(error)}`,
        ...(error instanceof RemoteVideoFailure &&
        error.code === "http" &&
        typeof error.params.status === "number"
          ? {
              code: "video.remote.error.http",
              params: { status: error.params.status },
            }
          : error instanceof RemoteVideoFailure && error.code === "not-video"
            ? { code: "video.remote.error.not-video" }
            : {
                code: "video.remote.error",
                params: { error: error instanceof Error ? error.message : String(error) },
              }),
      });
    }

    throw error;
  } finally {
    await fs.rm(partialPath, { force: true });
  }
}

const configWrites = new Map<string, Promise<void>>();

function updateCache<T>(update: () => Promise<T>): Promise<T> {
  const key = getCacheFilePath();
  const result = (configWrites.get(key) ?? Promise.resolve()).then(update);
  const tail = result.then(
    () => undefined,
    () => undefined
  );
  configWrites.set(key, tail);
  void tail.then(() => {
    if (configWrites.get(key) === tail) configWrites.delete(key);
  });
  return result;
}

function publishDownload(
  partialPath: string,
  localPath: string,
  {
    id,
    url,
    fileName,
    outputFileName,
    fileSize,
  }: {
    id: string;
    url: string;
    fileName?: string;
    outputFileName: string;
    fileSize: number;
  },
  signal?: AbortSignal
) {
  return updateCache(async () => {
    signal?.throwIfAborted();
    const config = await readCacheConfig();
    const existing = config.entries[id];
    const cached = existing && (await ensureEntry(existing));
    signal?.throwIfAborted();
    if (cached) return { localPath: cached.localPath, fileSize: cached.fileSize, cached: true };
    await fs.rename(partialPath, localPath);
    const now = new Date().toISOString();
    config.entries[id] = {
      id,
      url,
      localPath,
      fileName: fileName || outputFileName,
      fileSize,
      title: fileName,
      createdAt: config.entries[id]?.createdAt ?? now,
      lastAccessed: now,
    };
    await writeCacheConfig(config);
    return { localPath, fileSize, cached: false };
  });
}

function findCachedVideo(id: string, touch = false, signal?: AbortSignal) {
  return updateCache(async () => {
    signal?.throwIfAborted();
    const config = await readCacheConfig();
    const entry = config.entries[id];
    if (!entry) return null;
    const ensured = await ensureEntry(entry);
    signal?.throwIfAborted();
    if (!ensured) {
      delete config.entries[id];
      await writeCacheConfig(config);
      return null;
    }
    if (touch) {
      ensured.lastAccessed = new Date().toISOString();
      await writeCacheConfig(config);
    }
    return { cached: true, localPath: ensured.localPath, fileSize: ensured.fileSize };
  });
}

export function getRemoteVideoCacheStatus(url: string) {
  return findCachedVideo(keyOf(url));
}

const init = async () => {
  registerLibraryHandler(
    "remote-video-cache:add",
    async (
      _event,
      { url, localPath, title }: { url: string; localPath: string; title?: string }
    ): Promise<RemoteVideoResponse<RemoteVideoCacheEntry>> =>
      updateCache(async () => {
        try {
          if (!url || !localPath) {
            throw new RemoteVideoFailure("arguments");
          }
          const resolvedPath = resolveLocalPath(localPath);
          const stat = await fs.stat(resolvedPath);
          const id = keyOf(url);
          const config = await readCacheConfig();
          const now = new Date().toISOString();
          const existing = config.entries[id];
          const nextEntry: RemoteVideoCacheEntry = {
            id,
            url,
            localPath: resolvedPath,
            fileName: path.basename(resolvedPath),
            fileSize: stat.size,
            title: title || existing?.title || path.basename(resolvedPath),
            createdAt: existing?.createdAt ?? now,
            lastAccessed: now,
          };
          config.entries[id] = nextEntry;
          await writeCacheConfig(config);
          return { ok: true, value: nextEntry };
        } catch (error) {
          if (error instanceof RemoteVideoFailure) return { ok: false, failure: error.toData() };
          throw error;
        }
      })
  );

  registerLibraryHandler("remote-video-cache:list", () =>
    updateCache(async () => {
      const config = await readCacheConfig();
      const entries = Object.values(config.entries);
      const validEntries: RemoteVideoCacheEntry[] = [];
      let changed = false;
      for (const entry of entries) {
        const ensured = await ensureEntry(entry);
        if (ensured) {
          validEntries.push(ensured);
        } else {
          delete config.entries[entry.id];
          await removeRemoteResourceMapping(entry.url, entry.localPath);
          changed = true;
        }
      }
      if (changed) {
        await writeCacheConfig(config);
      }
      return validEntries.sort(
        (a, b) => new Date(b.lastAccessed).getTime() - new Date(a.lastAccessed).getTime()
      );
    })
  );

  registerLibraryHandler("remote-video-cache:delete", (_event, { id }: { id: string }) =>
    updateCache(async () => {
      const config = await readCacheConfig();
      const entry = config.entries[id];
      if (!entry) {
        return false;
      }
      try {
        await fs.unlink(resolveLocalPath(entry.localPath));
      } catch (error) {
        log.warn(
          "[RemoteVideoCache] delete file failed",
          error instanceof Error ? error.message : error
        );
      }
      delete config.entries[id];
      await writeCacheConfig(config);
      await removeRemoteResourceMapping(entry.url, entry.localPath);
      return true;
    })
  );

  registerLibraryHandler("remote-video-cache:clear", () =>
    updateCache(async () => {
      const config = await readCacheConfig();
      const entries = Object.values(config.entries);
      for (const entry of entries) {
        try {
          await fs.unlink(resolveLocalPath(entry.localPath));
        } catch (error) {
          log.warn(
            "[RemoteVideoCache] clear unlink failed",
            error instanceof Error ? error.message : error
          );
        }
        await removeRemoteResourceMapping(entry.url, entry.localPath);
      }
      await writeCacheConfig({ entries: {} });
    })
  );

  registerLibraryHandler(
    "remote-video-cache:download-with-progress",
    async (event, { url, fileName }: { url: string; fileName?: string }) => {
      const requestId = ++requestCounter;
      try {
        const result = await cacheRemoteVideo(url, {
          fileName,
          onProgress: progress => {
            if (!event.sender.isDestroyed())
              event.sender.send("remote-video-cache-progress", { ...progress, requestId });
          },
        });
        return { ok: true, value: { ...result, requestId } };
      } catch (error) {
        if (error instanceof RemoteVideoFailure) return { ok: false, failure: error.toData() };
        throw error;
      }
    }
  );

  registerLibraryHandler("remote-video-cache:get-status", (_event, { url }: { url: string }) =>
    getRemoteVideoCacheStatus(url)
  );
};

export default { init };
