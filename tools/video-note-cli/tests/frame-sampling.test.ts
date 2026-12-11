import { spawn } from "node:child_process";
import { stat } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { afterEach, expect, it, vi } from "vitest";
import { sampleVideoFrames } from "../src/core/frame-sampling.js";

vi.mock("node:child_process", async importOriginal => {
  const actual = await importOriginal<typeof import("node:child_process")>();
  return { ...actual, spawn: vi.fn(actual.spawn) };
});

const { spawn: spawnProcess } = await vi.importActual<typeof import("node:child_process")>(
  "node:child_process"
);

afterEach(() => {
  vi.mocked(spawn).mockClear();
  vi.unstubAllEnvs();
});

function useMediaFixture(script: string, onReady?: () => void) {
  let directory: string | undefined;
  vi.mocked(spawn).mockImplementationOnce((_binary, args, options) => {
    if (typeof options?.cwd !== "string") throw new Error("Expected a media working directory");
    directory = options.cwd;
    const file = args[args.indexOf("-i") + 1];
    const child = spawnProcess(process.execPath, ["-e", script, "--", file], {
      ...options,
      stdio: ["ignore", "ignore", "pipe"],
    });
    if (onReady) child.stderr.once("data", onReady);
    return child;
  });
  return async () => {
    if (!directory) throw new Error("Media process never started");
    await expect(stat(directory)).rejects.toMatchObject({ code: "ENOENT" });
  };
}

it.each([
  ["解码失败", "process.stderr.write('could not decode video'); process.exitCode = 2;"],
  ["取消", "process.stderr.write('ready'); setInterval(() => {}, 1000);"],
  ["没有视频流", "process.stderr.write('Output file does not contain any stream'); process.exitCode = 1;"],
])("抽帧遇到%s时删除临时目录及部分产物", async (outcome, script) => {
  const controller = new AbortController();
  const reason = new Error("cancelled by caller");
  const assertRemoved = useMediaFixture(
    `require('node:fs').writeFileSync('00000000.jpg', 'partial'); ${script}`,
    outcome === "取消" ? () => controller.abort(reason) : undefined
  );
  const result = sampleVideoFrames("notebook.mp4", [{ startMs: 0 }], controller.signal);
  if (outcome === "取消") await expect(result).rejects.toBe(reason);
  else if (outcome === "没有视频流") await expect(result).resolves.toEqual([[]]);
  else await expect(result).rejects.toThrow("could not decode video");
  await assertRemoved();
});

it("相对输入路径不受子进程 cwd 影响，且临时文件清理后仍能使用选中帧", async () => {
  const input = "notes with spaces/lecture.mp4";
  const jpeg = await sharp({ create: { width: 16, height: 16, channels: 3, background: "white" } })
    .jpeg()
    .toBuffer();
  const assertRemoved = useMediaFixture(`
    require('node:assert/strict').equal(process.argv[1], ${JSON.stringify(path.resolve(input))});
    const fs = require('node:fs');
    const jpeg = Buffer.from('${jpeg.toString("base64")}', 'base64');
    fs.writeFileSync('00000000.jpg', jpeg);
    fs.writeFileSync('00000001.jpg', jpeg);
  `);
  const frames = await sampleVideoFrames(input, [{ startMs: 0 }], new AbortController().signal);
  await assertRemoved();
  expect(frames).toEqual([
    [{ atMs: 0, dataUrl: `data:image/jpeg;base64,${jpeg.toString("base64")}` }],
  ]);
});

it.each([
  ["./explicit ffmpeg.exe", "./env ffmpeg.exe", path.resolve("explicit ffmpeg.exe")],
  [undefined, "./env ffmpeg.exe", path.resolve("env ffmpeg.exe")],
  [undefined, "ffmpeg", "ffmpeg"],
  [undefined, undefined, "ffmpeg"],
])("按显式路径 %s、环境变量 %s、PATH 的顺序选用 FFmpeg", async (ffmpegPath, env, selected) => {
  vi.stubEnv("FFMPEG_PATH", env);
  const assertRemoved = useMediaFixture("");
  await sampleVideoFrames("lecture.mp4", [{ startMs: 0 }], new AbortController().signal, { ffmpegPath });
  expect(vi.mocked(spawn).mock.calls[0]?.[0]).toBe(selected);
  await assertRemoved();
});

it("FFmpeg 可执行文件打不开时提示如何安装或配置", async () => {
  await expect(sampleVideoFrames("lecture.mp4", [{ startMs: 0 }], new AbortController().signal, {
    ffmpegPath: "./missing-directory/ffmpeg",
  })).rejects.toThrow(/FFmpeg.*PATH.*--ffmpeg-path.*FFMPEG_PATH/);
});
