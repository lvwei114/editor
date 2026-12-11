import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import { expect, it, vi } from "vitest";
import { withFixtureDirectory, withMcpClient } from "./mcp-test-helpers.js";

vi.mock("node:child_process", async importOriginal => {
  const real = await importOriginal<typeof import("node:child_process")>();
  return {
    ...real,
    spawn(binary: string, args: string[], options: import("node:child_process").SpawnOptions) {
      if (binary === "fixture-frames") {
        const input = args[args.indexOf("-i") + 1];
        return real.spawn(process.execPath, ["-e", "require('node:fs').copyFileSync(process.argv[1], '00000000.jpg')", input], options);
      }
      if (binary === "fixture-no-video") {
        return real.spawn(process.execPath, ["-e", "console.error('[out#0/image2 @ 000001f112] Output file does not contain any stream'); process.exitCode = 1"], options);
      }
      return real.spawn(binary, args, options);
    },
  };
});

it("同一次抽帧返回 JPEG 和无需图像能力即可使用的时间提示", () => withFixtureDirectory("sample-frames-", async directory => {
  const videoPath = join(directory, "sample.jpg");
  const jpeg = await sharp({ create: { width: 16, height: 16, channels: 3, background: "white" } }).jpeg().toBuffer();
  await writeFile(videoPath, jpeg);
  await withMcpClient(async client => {
    const result = await client.callTool({ name: "sample_video_frames", arguments: {
      videoPath, windows: [{ startMs: 0, endMs: 15_000 }], ffmpegPath: "fixture-frames",
    } });
    expect(result.structuredContent).toEqual({
      frames: [{ atMs: 0, timestamp: "00:00:00", dataUrl: `data:image/jpeg;base64,${jpeg.toString("base64")}` }],
      framesText: [expect.stringMatching(/\[00:00:00\]$/)],
    });
    expect(result.content).toEqual([{ type: "text", text: expect.stringMatching(/\[00:00:00\]$/) }]);
    expect(JSON.stringify(result.content)).not.toContain("data:image/");
  });
}));

it("没有视频流时保持每个时间窗的纯文本兜底，而非工具失败", () => withMcpClient(async client => {
  const result = await client.callTool({ name: "sample_video_frames", arguments: {
    videoPath: "audio-only.wav", windows: [{ startMs: 0, endMs: 2_000 }, { startMs: 2_000 }], ffmpegPath: "fixture-no-video",
  } });
  expect(result.structuredContent).toEqual({
    frames: [],
    framesText: [expect.stringMatching(/^\[00:00:00\]\s+\S/), expect.stringMatching(/^\[00:00:02\]\s+\S/)],
  });
  expect(result.content).toEqual([{ type: "text", text: expect.stringMatching(/\[00:00:00\].*\n\[00:00:02\]/) }]);
}));
