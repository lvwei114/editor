import { readdir } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import { transcriptExtensions } from "./core/pipeline.js";

const videoExtensions = new Set([".mp4", ".mov", ".mkv", ".webm", ".m4v", ".avi", ".mpeg", ".mpg", ".wmv", ".flv", ".ts", ".mts", ".m2ts"]);
const coursewareExtensions = [".pptx", ".pdf"];

export interface VideoJob {
  videoPath: string;
  transcriptPath?: string;
  coursewarePath?: string;
  out: string;
}

export type BatchResult = { job: VideoJob } & ({ ok: true } | { ok: false; error: unknown });

export function notesPath(videoPath: string) {
  return `${videoPath.slice(0, videoPath.length - extname(videoPath).length)}.notes.md`;
}

function nameKey(name: string) {
  return process.platform === "win32" ? name.toLowerCase() : name;
}

export async function discoverJobs(directory: string, signal: AbortSignal): Promise<VideoJob[]> {
  const files = (await readdir(directory, { withFileTypes: true }))
    .filter(entry => entry.isFile()).map(entry => entry.name).sort();
  signal.throwIfAborted();
  const sidecars = new Map<string, string>();
  const sidecarExtensions = new Set([...transcriptExtensions, ...coursewareExtensions]);
  function sidecarKey(stem: string, extension: string) {
    return `${nameKey(stem)}${extension}`;
  }
  for (const file of files) {
    const ext = extname(file);
    if (!sidecarExtensions.has(ext.toLowerCase())) continue;
    const key = sidecarKey(basename(file, ext), ext.toLowerCase());
    if (!sidecars.has(key)) sidecars.set(key, join(directory, file));
  }
  function match(stem: string, extensions: readonly string[]) {
    for (const ext of extensions) {
      const candidate = sidecars.get(sidecarKey(stem, ext));
      if (candidate) return candidate;
    }
  }
  return files.filter(file => videoExtensions.has(extname(file).toLowerCase())).map(file => {
    const stem = basename(file, extname(file));
    const videoPath = join(directory, file);
    return {
      videoPath,
      transcriptPath: match(stem, transcriptExtensions),
      coursewarePath: match(stem, coursewareExtensions),
      out: notesPath(videoPath),
    };
  });
}

export async function runBatch(
  jobs: readonly VideoJob[],
  concurrency: number,
  signal: AbortSignal,
  run: (job: VideoJob) => Promise<void>,
): Promise<BatchResult[]> {
  if (!Number.isSafeInteger(concurrency) || concurrency < 1) throw new RangeError("并发数必须是正整数。");
  const outputCounts = new Map<string, number>();
  for (const job of jobs) {
    const out = nameKey(job.out);
    outputCounts.set(out, (outputCounts.get(out) ?? 0) + 1);
  }

  let next = 0;
  const results: BatchResult[] = [];
  async function worker() {
    while (!signal.aborted && next < jobs.length) {
      const index = next++;
      const job = jobs[index];
      try {
        if (outputCounts.get(nameKey(job.out)) !== 1) {
          throw new Error("同名视频会覆盖同一份笔记，请先重命名视频。");
        }
        await run(job);
        results[index] = { job, ok: true };
      } catch (error) {
        results[index] = { job, ok: false, error };
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, jobs.length) }, worker));
  signal.throwIfAborted();
  return results;
}
