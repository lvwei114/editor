import { spawn } from "node:child_process";
import { mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { createTranscriber } from "../src/core/asr.js";

vi.mock("node:child_process", async importOriginal => {
  const actual = await importOriginal<typeof import("node:child_process")>();
  return { ...actual, spawn: vi.fn(actual.spawn) };
});
const { spawn: spawnProcess } = await vi.importActual<typeof import("node:child_process")>("node:child_process");

const signal = () => new AbortController().signal;
const remote = createTranscriber({ backend: "openai", baseUrl: "https://asr.test/v1", apiKey: "fixture-only" });

function useChildFixture(script: string) {
  let directory: string | undefined;
  const argsSeen: string[] = [];
  vi.mocked(spawn).mockImplementationOnce((command, args, options) => {
    if (typeof options?.cwd !== "string") throw new Error("Expected working directory");
    argsSeen.push(command, ...args);
    directory = options.cwd;
    return spawnProcess(process.execPath, ["-e", script], { ...options, stdio: ["ignore", "ignore", "pipe"] });
  });
  return {
    argsSeen,
    async assertCleaned() {
      if (!directory) throw new Error("Fixture process did not run");
      await expect(stat(directory)).rejects.toMatchObject({ code: "ENOENT" });
    },
  };
}

const ffmpegChunks = `
  const fs = require('node:fs');
  fs.writeFileSync('segments.csv', 'audio-00000.wav,0.000000,600.025000\\naudio-00001.wav,600.025000,610.000000\\n');
  fs.writeFileSync('audio-00000.wav', 'first');
  fs.writeFileSync('audio-00001.wav', 'second');
`;

afterEach(() => {
  vi.mocked(spawn).mockReset();
  vi.unstubAllGlobals();
});

it("云端 ASR 逐段上传音频，并把服务返回的相对时间拼回媒体时间轴", async () => {
  const extracted = useChildFixture(ffmpegChunks);
  vi.stubGlobal("fetch", vi.fn(async (url: URL, request: RequestInit) => {
    expect(url.pathname).toBe("/v1/audio/transcriptions");
    expect(new Headers(request.headers).get("Authorization")).toBe("Bearer fixture-only");
    const form = request.body as FormData;
    expect(form.get("response_format")).toBe("verbose_json");
    const file = form.get("file") as File;
    const text = await file.text();
    return Response.json({ segments: [{ start: 0.25, end: 0.75, text }] });
  }));
  await expect(remote("lesson.mp4", signal(), "fixture-ffmpeg")).resolves.toEqual([
    { startMs: 250, endMs: 750, text: "first" },
    { startMs: 600275, endMs: 600775, text: "second" },
  ]);
  expect(extracted.argsSeen[0]).toBe("fixture-ffmpeg");
  await extracted.assertCleaned();
});

it("本地 ASR 将抽出的音频交给 whisper-cli 并导入字幕，不请求网络", async () => {
  const dir = await mkdtemp(join(tmpdir(), "video-note-asr-model-"));
  try {
    const modelPath = join(dir, "model.bin");
    await writeFile(modelPath, "fixture");
    useChildFixture(`require('node:fs').writeFileSync('audio.wav', 'audio');`);
    const whispered = useChildFixture(`
      const fs = require('node:fs');
      require('node:assert/strict').equal(fs.readFileSync('audio.wav', 'utf8'), 'audio');
      fs.writeFileSync('transcript.srt', '1\\n00:00:01,200 --> 00:00:03,100\\nlecture');
    `);
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const transcribe = createTranscriber({ backend: "whisper-cli", binary: "fixture-whisper", modelPath });
    await expect(transcribe("lesson.mp4", signal())).resolves.toEqual([{ startMs: 1200, endMs: 3100, text: "lecture" }]);
    expect(whispered.argsSeen[0]).toBe("fixture-whisper");
    expect(whispered.argsSeen).toContain(modelPath);
    expect(fetch).not.toHaveBeenCalled();
    await whispered.assertCleaned();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it("云端 ASR 拒绝请求时不会回显服务响应中的密钥，并清理暂存音频", async () => {
  const extracted = useChildFixture(ffmpegChunks);
  vi.stubGlobal("fetch", vi.fn(async () => new Response("echo fixture-only", { status: 401 })));
  const failure = await remote("lesson.mp4", signal()).catch((error: unknown) => error);
  expect(failure).toBeInstanceOf(Error);
  expect((failure as Error).message).toContain("401");
  expect((failure as Error).message).not.toContain("fixture-only");
  await extracted.assertCleaned();
});

it("取消云端 ASR 会传递到请求，不继续上传其余音频并清理暂存文件", async () => {
  const extracted = useChildFixture(ffmpegChunks);
  const controller = new AbortController();
  const reason = new Error("Cancelled by test caller");
  const fetch = vi.fn(async (_url: URL, request: RequestInit) => {
    expect(request.signal).toBe(controller.signal);
    controller.abort(reason);
    request.signal?.throwIfAborted();
    throw new Error("Request was not cancelled");
  });
  vi.stubGlobal("fetch", fetch);
  await expect(remote("lesson.mp4", controller.signal)).rejects.toBe(reason);
  expect(fetch).toHaveBeenCalledTimes(1);
  await extracted.assertCleaned();
});
