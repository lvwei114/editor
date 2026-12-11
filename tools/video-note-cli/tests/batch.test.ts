import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { expect, it } from "vitest";
import { discoverJobs, runBatch, type VideoJob } from "../src/batch.js";

it("批处理按名称和扩展名优先级为视频匹配字幕和课件", async () => {
  const directory = await mkdtemp(join(tmpdir(), "video-note-batch-"));
  try {
    const names = ["lesson.mp4", "lesson.SRT", "lesson.vtt", "lesson.pdf", "lesson.PPTX", "second.MKV", "other.srt"];
    await Promise.all(names.map(name => writeFile(join(directory, name), "fixture")));
    const jobs = await discoverJobs(directory, new AbortController().signal);
    expect(jobs).toEqual([
      { videoPath: join(directory, "lesson.mp4"), transcriptPath: join(directory, "lesson.SRT"), coursewarePath: join(directory, "lesson.PPTX"), out: join(directory, "lesson.notes.md") },
      { videoPath: join(directory, "second.MKV"), out: join(directory, "second.notes.md"), transcriptPath: undefined, coursewarePath: undefined },
    ]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

it("达到并发上限时等待已有任务，单个失败后继续剩余视频", async () => {
  const jobs = ["a", "b", "c"].map(name => ({ videoPath: `${name}.mp4`, out: `${name}.md` }));
  let unblock!: () => void;
  const blocked = new Promise<void>(resolve => { unblock = resolve; });
  let markStarted!: () => void;
  const secondStarted = new Promise<void>(resolve => { markStarted = resolve; });
  const started: string[] = [];
  const failed = new Error("bad source");
  const result = runBatch(jobs, 2, new AbortController().signal, async job => {
    started.push(job.videoPath);
    if (job === jobs[0]) {
      await blocked;
      throw failed;
    }
    if (job === jobs[1]) {
      markStarted();
      await blocked;
    }
  });
  await secondStarted;
  expect(started).toEqual(["a.mp4", "b.mp4"]);
  unblock();
  await expect(result).resolves.toEqual([
    { job: jobs[0], ok: false, error: failed },
    { job: jobs[1], ok: true },
    { job: jobs[2], ok: true },
  ]);
  expect(started).toContain("c.mp4");
});

it("拒绝会互相覆盖的批处理输出，仍然处理其他视频", async () => {
  const jobs: VideoJob[] = [
    { videoPath: "same.mp4", out: "same.notes.md" },
    { videoPath: "same.mkv", out: "same.notes.md" },
    { videoPath: "other.mp4", out: "other.notes.md" },
  ];
  const processed: string[] = [];
  const results = await runBatch(jobs, 2, new AbortController().signal, async job => {
    processed.push(basename(job.videoPath));
  });
  expect(results.map(result => result.ok)).toEqual([false, false, true]);
  expect(processed).toEqual(["other.mp4"]);
});
