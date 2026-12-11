import { expect, it } from "vitest";
import { withMcpClient } from "./mcp-test-helpers.js";

it("短字幕合并成一个文字块；视觉窗可直接用于抽帧，末窗开放到视频结尾", () => withMcpClient(async client => {
  const segments = [
    { startMs: 0, endMs: 1000, text: "开头" },
    { startMs: 1_500_000, endMs: 1_501_000, text: "下一段" },
  ];
  const text = await client.callTool({ name: "plan_chunks", arguments: { segments } });
  expect(text.structuredContent).toEqual({ chunks: ["[00:00:00] 开头\n[00:25:00] 下一段"] });

  const visual = await client.callTool({ name: "plan_chunks", arguments: { segments, mode: "visual" } });
  expect(visual.structuredContent).toEqual({ chunks: [{ startMs: 0, endMs: 1_500_000 }, { startMs: 1_500_000 }] });

  const blank = await client.callTool({ name: "plan_chunks", arguments: { mode: "visual", segments: [{ startMs: 0, endMs: 1000, text: " " }] } });
  expect(blank.structuredContent).toEqual({ chunks: [] });
  const invalid = await client.callTool({ name: "plan_chunks", arguments: { segments: [{ startMs: 2000, endMs: 1000, text: "bad" }] } });
  expect(invalid.isError).toBe(true);
}));

it("需拆分的长字幕不会把跨过 25 分钟边界的句子塞进上一块", () => withMcpClient(async client => {
  const first = "甲".repeat(11_000);
  const second = "乙".repeat(8_000);
  const third = "丙".repeat(15_000);
  const result = await client.callTool({ name: "plan_chunks", arguments: { segments: [
    { startMs: 0, endMs: 1000, text: first },
    { startMs: 1_500_000, endMs: 1_501_000, text: second },
    { startMs: 1_560_000, endMs: 1_561_000, text: third },
  ] } });
  expect(result.structuredContent).toEqual({ chunks: [
    `[00:00:00] ${first}`, `[00:25:00] ${second}`, `[00:26:00] ${third}`,
  ] });
}));
