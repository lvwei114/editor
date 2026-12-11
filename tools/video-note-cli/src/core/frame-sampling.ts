import { spawn } from "node:child_process";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { alignVideoFrames, capVideoFrames, frameGrid, retainSlideAnchors } from "./frame-selection.js";
import type { SampledVideoFrame, VideoFrameWindow } from "./types.js";

const intervalSeconds = 15;
const framesPerWindow = 12;

interface FrameSamplingOptions {
  ffmpegPath?: string;
}

function runMediaProcess(
  binary: string,
  args: string[],
  cwd: string,
  signal: AbortSignal
): Promise<void> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const child = spawn(binary, args, {
      cwd,
      windowsHide: true,
      stdio: ["ignore", "ignore", "pipe"],
    });
    let log = "";
    let failure: Error | undefined;
    const cancel = () => child.kill("SIGKILL");
    signal.addEventListener("abort", cancel, { once: true });
    child.stderr.setEncoding("utf8").on("data", chunk => {
      log = (log + String(chunk)).slice(-65536);
    });
    child.on("error", error => {
      failure = error;
    });
    // The child can still have files open after an abort or exit event.
    child.on("close", code => {
      signal.removeEventListener("abort", cancel);
      if (signal.aborted) reject(signal.reason);
      else if (failure) reject(failure);
      else if (code !== 0) reject(new Error(log.trim() || `媒体进程退出：${code}`));
      else resolve();
    });
    if (signal.aborted) cancel();
  });
}

export async function sampleVideoFrames(
  localPath: string,
  windows: readonly VideoFrameWindow[],
  signal: AbortSignal,
  options: FrameSamplingOptions = {}
): Promise<SampledVideoFrame[][]> {
  signal.throwIfAborted();
  const configuredPath = options.ffmpegPath?.trim() || process.env.FFMPEG_PATH?.trim();
  const binary = configuredPath && /[\\/]/.test(configuredPath)
    ? path.resolve(configuredPath)
    : configuredPath || "ffmpeg";
  const inputPath = path.resolve(localPath);
  const directory = await mkdtemp(path.join(os.tmpdir(), "video-note-frames-"));
  try {
    try {
      await runMediaProcess(
        binary,
        [
          "-nostdin",
          "-hide_banner",
          "-loglevel",
          "error",
          "-protocol_whitelist",
          "file",
          "-i",
          inputPath,
          "-map",
          "0:V:0?",
          "-an",
          "-sn",
          "-dn",
          "-vf",
          `fps=1/${intervalSeconds}:start_time=0:round=up,scale='min(1024,iw)':-2`,
          "-pix_fmt",
          "yuvj420p",
          "-q:v",
          "4",
          "-start_number",
          "0",
          "%08d.jpg",
        ],
        directory,
        signal
      );
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof Error) {
        if (
          "code" in error &&
          (error.code === "ENOENT" || error.code === "EACCES" || error.code === "EPERM")
        ) {
          throw new Error(
            `无法启动 FFmpeg（${binary}）。请安装 FFmpeg 并加入 PATH，或通过 --ffmpeg-path / FFMPEG_PATH 指定可执行文件。`,
            { cause: error }
          );
        }
        if (/does not contain any stream/i.test(error.message)) return windows.map(() => []);
      }
      throw error;
    }
    const frames: { atMs: number; path: string; grid: Uint8Array }[] = [];
    for (const name of (await readdir(directory)).sort()) {
      if (!/^\d{8}\.jpg$/.test(name)) continue;
      signal.throwIfAborted();
      const framePath = path.join(directory, name);
      const grid = await sharp(framePath)
        .resize(frameGrid.width, frameGrid.height, { fit: "fill" })
        .greyscale()
        .raw()
        .toBuffer();
      frames.push({
        atMs: Number.parseInt(name, 10) * intervalSeconds * 1000,
        path: framePath,
        grid,
      });
    }
    const groups: SampledVideoFrame[][] = [];
    for (const group of alignVideoFrames(frames, windows)) {
      const selected: SampledVideoFrame[] = [];
      for (const frame of capVideoFrames(retainSlideAnchors(group), framesPerWindow)) {
        signal.throwIfAborted();
        const jpeg = await readFile(frame.path, { signal });
        selected.push({
          atMs: frame.atMs,
          dataUrl: `data:image/jpeg;base64,${jpeg.toString("base64")}`,
        });
      }
      groups.push(selected);
    }
    signal.throwIfAborted();
    return groups;
  } finally {
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  }
}
