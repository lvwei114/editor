import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { withFixtureDirectory, withMcpClient } from "./mcp-test-helpers.js";

const launches = vi.hoisted(() => [] as { binary: string; args: string[] }[]);
vi.mock("node:child_process", async importOriginal => {
  const real = await importOriginal<typeof import("node:child_process")>();
  return {
    ...real,
    spawn(binary: string, args: string[], options: import("node:child_process").SpawnOptions) {
      launches.push({ binary, args });
      if (!binary.startsWith("fixture-")) return real.spawn(binary, args, options);
      const script = binary.endsWith("ffmpeg")
        ? "require('node:fs').writeFileSync('audio.wav', '')"
        : "const fs = require('node:fs'); fs.accessSync('audio.wav'); fs.writeFileSync('transcript.srt', process.argv[1]);";
      return real.spawn(process.execPath, ["-e", script, "1\n00:00:00,500 --> 00:00:01,250\n你好\n"], options);
    },
  };
});

beforeEach(() => { launches.length = 0; });
afterEach(() => vi.unstubAllEnvs());

it.each([true, false])("转录可用，显式入参优先于环境变量（显式参数：%s）", explicit => withFixtureDirectory("transcribe-", async directory => {
  const envModel = join(directory, "env-model.bin");
  const argumentModel = join(directory, "argument-model.bin");
  const modelPath = explicit ? argumentModel : envModel;
  await writeFile(modelPath, "fixture");
  vi.stubEnv("ASR_WHISPER_MODEL_PATH", envModel);
  vi.stubEnv("ASR_WHISPER_PATH", "fixture-env-whisper");
  vi.stubEnv("ASR_LANGUAGE", "en");
  vi.stubEnv("FFMPEG_PATH", "fixture-env-ffmpeg");
  await withMcpClient(async client => {
    const overrides = explicit ? { modelPath, binary: "fixture-arg-whisper", language: "zh", ffmpegPath: "fixture-arg-ffmpeg" } : {};
    const result = await client.callTool({ name: "transcribe_audio", arguments: { videoPath: "video.mp4", ...overrides } });
    expect(result.structuredContent).toEqual({ segments: [{ startMs: 500, endMs: 1250, text: "你好" }], count: 1 });
    expect(launches.map(({ binary }) => binary)).toEqual(explicit
      ? ["fixture-arg-ffmpeg", "fixture-arg-whisper"] : ["fixture-env-ffmpeg", "fixture-env-whisper"]);
    const whisper = launches[1].args;
    expect(whisper[whisper.indexOf("-m") + 1]).toBe(modelPath);
    expect(whisper[whisper.indexOf("-l") + 1]).toBe(explicit ? "zh" : "en");
  });
}));

it("未配置模型或指定模型不存在时，在抽音和转录之前失败", () => withFixtureDirectory("transcribe-", async directory => {
  vi.stubEnv("ASR_WHISPER_MODEL_PATH", undefined);
  await withMcpClient(async client => {
    const missingModel = join(directory, "missing-model.bin");
    for (const modelPath of [undefined, missingModel]) {
      const result = await client.callTool({ name: "transcribe_audio", arguments: {
        videoPath: "video.mp4", ffmpegPath: "fixture-arg-ffmpeg", ...(modelPath ? { modelPath } : {}),
      } });
      expect(result.isError).toBe(true);
      expect(result.content).toEqual([{ type: "text", text: expect.stringContaining("ASR_WHISPER_MODEL_PATH") }]);
      expect(JSON.stringify(result.content)).not.toContain("missing-model.bin");
      expect(launches).toEqual([]);
    }
  });
}));
