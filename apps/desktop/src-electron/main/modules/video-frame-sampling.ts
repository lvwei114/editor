import { ipcMain, type WebContents } from "electron";
import { stat } from "node:fs/promises";
import path from "node:path";
import type {
  VideoFrameProgress,
  VideoFrameSource,
  VideoFrameWindow,
} from "../../../shared/video-frame-sampling";
import { cacheRemoteVideo } from "./remote-video-cache";
import { ensureOnlineVideo, getOnlineVideoCacheStatus } from "./online-video-cache";
import { sampleVideoFrames } from "../services/video-frame-sampling";
import { resolveLibraryResourcePath } from "@tau/shared/resource-path";
import { libraryExecution } from "../services/library-storage/host";
import { resourceContextForLocation } from "../services/library-storage/resource-context";
import { libraryRequestHandler } from "../services/library-storage/request";

async function resolveLocalVideo(
  source: VideoFrameSource,
  signal: AbortSignal,
  report: (progress: VideoFrameProgress) => void
) {
  if (source.kind === "http") {
    const url = new URL(source.url);
    if (url.protocol !== "http:" && url.protocol !== "https:")
      throw new Error("Expected HTTP video");
    let lastPercent: number | undefined;
    return (
      await cacheRemoteVideo(source.url, {
        signal,
        onProgress: p => {
          const percent = p.total ? Math.min(100, Math.floor(p.progress)) : undefined;
          if (
            p.stage === "downloading" &&
            (p.code === "video.remote.start" || percent !== lastPercent)
          ) {
            lastPercent = percent;
            report({ phase: "caching", percent });
          }
        },
      })
    ).localPath;
  }
  if (source.kind === "online") {
    const cached = await getOnlineVideoCacheStatus(source, signal);
    signal.throwIfAborted();
    if (cached) return cached.localPath;
    report({ phase: "caching" });
    return (
      await ensureOnlineVideo(source, {
        signal,
        onProgress: ({ stage, percent }) =>
          report({ phase: "caching", percent: stage === "downloading" ? percent : undefined }),
      })
    ).localPath;
  }
  if (source.kind !== "local" || !source.path) throw new Error("Expected local video file");
  const localPath = path.resolve(
    resolveLibraryResourcePath(
      source.path,
      resourceContextForLocation(libraryExecution.paths().location)
    )
  );
  if (!(await stat(localPath)).isFile()) throw new Error("Expected local video file");
  return localPath;
}

const init = () => {
  const active = new Map<string, { sender: WebContents; controller: AbortController }>();
  ipcMain.handle(
    "video-frames:sample",
    libraryRequestHandler(
      async (event, id: string, source: VideoFrameSource, windows: VideoFrameWindow[]) => {
        const sender = event.sender;
        const key = `${sender.id}:${id}`;
        if (active.has(key)) throw new Error("Video sampling already started");
        if (
          !Array.isArray(windows) ||
          windows.some(
            ({ startMs, endMs }, index) =>
              !Number.isFinite(startMs) ||
              startMs < 0 ||
              (endMs === undefined
                ? index !== windows.length - 1
                : !Number.isFinite(endMs) || endMs < startMs) ||
              (index > 0 && startMs < (windows[index - 1].endMs ?? Infinity))
          )
        )
          throw new Error("Invalid video frame windows");
        if (!windows.length) return [];
        const controller = new AbortController();
        const { signal } = controller;
        const cancel = () => controller.abort();
        const report = (progress: VideoFrameProgress) => {
          if (!signal.aborted && !sender.isDestroyed())
            sender.send("video-frames:progress", id, progress);
        };
        active.set(key, { sender, controller });
        sender.once("destroyed", cancel);
        try {
          const localPath = await resolveLocalVideo(source, signal, report);
          signal.throwIfAborted();
          report({ phase: "sampling" });
          return await sampleVideoFrames(localPath, windows, signal);
        } finally {
          sender.removeListener("destroyed", cancel);
          active.delete(key);
        }
      }
    )
  );
  ipcMain.handle("video-frames:cancel", (event, id: string) => {
    const request = active.get(`${event.sender.id}:${id}`);
    if (request?.sender === event.sender) request.controller.abort();
  });
};

export default { init };
