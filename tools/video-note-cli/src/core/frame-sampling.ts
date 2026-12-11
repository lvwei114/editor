import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { alignVideoFrames, capVideoFrames, frameGrid, retainSlideAnchors } from "./frame-selection.js";
import { runFfmpeg } from "./media-process.js";
import type { SampledVideoFrame, VideoFrameWindow } from "./types.js";

const intervalSeconds = 15;
const framesPerWindow = 12;

interface FrameSamplingOptions {
  ffmpegPath?: string;
}

export async function sampleVideoFrames(
  localPath: string,
  windows: readonly VideoFrameWindow[],
  signal: AbortSignal,
  options: FrameSamplingOptions = {}
): Promise<SampledVideoFrame[][]> {
  signal.throwIfAborted();
  const inputPath = path.resolve(localPath);
  const directory = await mkdtemp(path.join(os.tmpdir(), "video-note-frames-"));
  try {
    try {
      await runFfmpeg(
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
        signal,
        options.ffmpegPath,
      );
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof Error && /does not contain any stream/i.test(error.message)) return windows.map(() => []);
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
