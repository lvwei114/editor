import { mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createTranscriber } from "../src/core/asr.js";
import { runMediaProcess } from "../src/core/media-process.js";

const launches = vi.hoisted(() => [] as { binary: string; args: string[]; cwd: string }[]);
vi.mock("node:child_process", async importOriginal => {
  const real = await importOriginal<typeof import("node:child_process")>();
  return {
    ...real,
    spawn(binary: string, args: string[], options: import("node:child_process").SpawnOptions) {
      if (binary !== "fixture-ffmpeg" && binary !== "fixture-whisper") return real.spawn(binary, args, options);
      launches.push({ binary, args, cwd: String(options.cwd) });
      const script = binary === "fixture-ffmpeg"
        ? "require('node:fs').writeFileSync(process.argv[1], '')"
        : "require('node:fs').accessSync('audio.wav'); require('node:fs').writeFileSync('transcript.srt', process.argv[1])";
      const output = binary === "fixture-ffmpeg" ? args.at(-1) ?? "" : "1\n00:00:00,500 --> 00:00:01,000\n你好\n";
      return real.spawn(process.execPath, ["-e", script, output], options);
    },
  };
});

let directory: string;

beforeEach(async () => {
  const fixtures = join(import.meta.dirname, "..", ".tmp");
  await mkdir(fixtures, { recursive: true });
  directory = await mkdtemp(join(fixtures, "asr-"));
  launches.length = 0;
});
afterEach(() => rm(directory, { recursive: true, force: true }));

it.each([
  { language: undefined, limit: "50", cliLanguage: "auto" },
  { language: "  ", limit: "50", cliLanguage: "auto" },
  { language: "auto", limit: "50", cliLanguage: "auto" },
  { language: "zh", limit: "50", cliLanguage: "zh" },
  { language: "ja", limit: "50", cliLanguage: "ja" },
  { language: "ko", limit: "50", cliLanguage: "ko" },
  { language: "en", limit: "100", cliLanguage: "en" },
])("以 $cliLanguage 转录时，使用 $limit 字符断句并导入字幕", async ({ language, limit, cliLanguage }) => {
  const modelPath = join(directory, "model.bin");
  await writeFile(modelPath, "fixture");
  const transcribe = createTranscriber({ binary: "fixture-whisper", modelPath, language });
  const segments = await transcribe(join(directory, "video.mp4"), new AbortController().signal, "fixture-ffmpeg");
  const invocation = launches.find(launch => launch.binary === "fixture-whisper");
  expect(invocation).toBeDefined();
  if (!invocation) throw new Error("whisper-cli did not start");
  const { args, cwd } = invocation;
  expect(args.slice(args.indexOf("--max-len"), args.indexOf("--max-len") + 2)).toEqual(["--max-len", limit]);
  expect(args.slice(args.indexOf("-l"), args.indexOf("-l") + 2)).toEqual(["-l", cliLanguage]);
  expect(segments).toEqual([{ startMs: 500, endMs: 1000, text: "你好" }]);
  await expect(stat(cwd)).rejects.toMatchObject({ code: "ENOENT" });
});

it("空模型路径、缺失模型或模型路径是目录时，启动 FFmpeg 前就失败", async () => {
  expect(() => createTranscriber({ modelPath: " " })).toThrow();
  for (const modelPath of [directory, join(directory, "missing.bin")]) {
    const transcribe = createTranscriber({ binary: "fixture-whisper", modelPath });
    await expect(transcribe("video.mp4", new AbortController().signal, "fixture-ffmpeg")).rejects.toThrow();
  }
  expect(launches).toEqual([]);
});

it("真实子进程的 stderr 只保留脱敏、限长的诊断文本", async () => {
  const secrets = [
    "https://user:example@example.invalid/a?token=demo", "C:\\Private Folder\\video.mp4",
    "/private/video.mp4", "quoted-text", "unnamed-secret", "demo-credentials", "sk-fake", "hf_fake", "A".repeat(40),
  ];
  const stderr = [
    `Error: ${secrets[0]}`, `Error: ${secrets[1]}`, `Error: ${secrets[2]}`, `Error: '${secrets[3]}'`,
    `Error: Authorization: Bearer ${secrets[4]}`, `Error: apiKey=${secrets[5]}`,
    ...secrets.slice(6).map(secret => `Error: ${secret}`), "word ".repeat(120),
  ].join("\n");
  const error: unknown = await runMediaProcess(process.execPath, ["-e", "console.error(process.argv[1]); process.exitCode = 3", stderr],
    directory, new AbortController().signal).catch(error => error);
  expect(error).toBeInstanceOf(Error);
  if (!(error instanceof Error)) throw new Error("process did not fail");
  for (const secret of secrets) expect(error.message).not.toContain(secret);
  for (const redaction of ["[url]", "[path]", "[redacted]", "[credential]"]) expect(error.message).toContain(redaction);
  expect(error.message.length).toBeLessThanOrEqual(500);
});

it("启动失败时保留错误类别，不返回可执行文件的原始路径", async () => {
  const binary = join(directory, "not-installed-example-token");
  const error: unknown = await runMediaProcess(binary, [], directory, new AbortController().signal).catch(error => error);
  expect(error).toMatchObject({ code: "ENOENT" });
  if (!(error instanceof Error)) throw new Error("process did not fail");
  expect(error.message).not.toContain(binary);
});


it("同步拒绝无效的进程参数时，不回显 Node 错误里的原始参数", async () => {
  const value = "fixture\u0000example-token";
  const error: unknown = await runMediaProcess(process.execPath, [value], directory, new AbortController().signal).catch(error => error);
  expect(error).toBeInstanceOf(Error);
  if (!(error instanceof Error)) throw new Error("process did not fail");
  expect(error.message).not.toContain("example-token");
});
