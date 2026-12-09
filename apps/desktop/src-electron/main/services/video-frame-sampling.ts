import os from "node:os";
import path from "node:path";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import sharp from "sharp";
import type { SampledVideoFrame, VideoFrameWindow } from "../../../shared/video-frame-sampling";
import FfmpegService from "../utils/FfmpegService";
import { runMediaProcess, waitForCompiler } from "./compiler-process";
import {
  alignVideoFrames,
  capVideoFrames,
  frameGrid,
  retainSlideAnchors,
} from "./video-frame-selection";

const intervalSeconds = 15;
const framesPerWindow = 12;

export async function sampleVideoFrames(
  localPath: string,
  windows: readonly VideoFrameWindow[],
  signal: AbortSignal
): Promise<SampledVideoFrame[][]> {
  const binary = await waitForCompiler(() => FfmpegService.ensureBinary(), signal);
  const directory = await mkdtemp(path.join(os.tmpdir(), "tau-video-frames-"));
  try {
    signal.throwIfAborted();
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
          localPath,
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
      if (error instanceof Error && /does not contain any stream/i.test(error.message))
        return windows.map(() => []);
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
