import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { checkEnvironment } from "../src/env.js";

const failedProbes = vi.hoisted(() => new Set<string>());
vi.mock("node:child_process", () => ({
  execFile(file: string, [flag]: string[], _options: unknown, callback: (error: Error | null, stdout: string) => void) {
    if (failedProbes.has(file)) callback(new Error("probe-only-secret"), "");
    else callback(null, flag === "-version" ? "ffmpeg version 7.1.1 Copyright" : "");
  },
}));

let directory: string;
const binaryName = (name: string) => process.platform === "win32" ? `${name}.exe` : name;

beforeEach(async () => {
  const fixtures = join(import.meta.dirname, "..", ".tmp");
  await mkdir(fixtures, { recursive: true });
  directory = await mkdtemp(join(fixtures, "environment-"));
  failedProbes.clear();
});
afterEach(() => rm(directory, { recursive: true, force: true }));

async function executable(name: string) {
  const file = join(directory, binaryName(name));
  await writeFile(file, "");
  await chmod(file, 0o755);
  return file;
}

it("找不到依赖时，提供下一步配置，但不关闭课件解析", async () => {
  const result = await checkEnvironment({ PATH: directory });
  expect(result.capabilities).toEqual({ canSampleFrames: false, canTranscribe: false, canParseCourseware: true });
  for (const [component, variable] of [
    [result.ffmpeg, "FFMPEG_PATH"], [result.transcriber, "ASR_WHISPER_PATH"], [result.model, "ASR_WHISPER_MODEL_PATH"],
  ] as const) {
    expect(component).toMatchObject({ available: false, hint: expect.stringContaining(variable) });
    expect(component).toMatchObject({ hint: expect.stringMatching(/https:\/\/\S+/) });
  }
});

it("在 PATH 找 FFmpeg 和 whisper-cli，只在模型文件也可用时开启转录能力", async () => {
  const ffmpeg = await executable("ffmpeg");
  const whisper = await executable("whisper-cli");
  const model = join(directory, "model.bin");
  const base = { PATH: directory };
  const noModel = await checkEnvironment({ ...base, ASR_WHISPER_MODEL_PATH: directory });
  expect(noModel.capabilities).toMatchObject({ canSampleFrames: true, canTranscribe: false });
  await writeFile(model, "fixture");
  const result = await checkEnvironment({ ...base, ASR_WHISPER_MODEL_PATH: model });
  expect(result.ffmpeg).toEqual({ available: true, path: ffmpeg, version: "7.1.1" });
  expect(result.transcriber).toEqual({ available: true, path: whisper });
  expect(result.model).toEqual({ available: true, path: model });
  expect(result.capabilities.canTranscribe).toBe(true);
});

it("显式路径优先；程序无法启动时不泄露探测错误，也不默默回退", async () => {
  await executable("ffmpeg");
  const override = await executable("ffmpeg-override");
  const env = { PATH: directory, FFMPEG_PATH: override };
  expect((await checkEnvironment(env)).ffmpeg).toMatchObject({ available: true, path: override });
  failedProbes.add(override);
  const result = await checkEnvironment(env);
  expect(result.ffmpeg).toMatchObject({ available: false });
  expect(result.capabilities.canSampleFrames).toBe(false);
  expect(JSON.stringify(result)).not.toContain("probe-only-secret");
});
