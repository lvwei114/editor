import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import { segmentSchema } from "../src/tools/schema.js";
import { withFixtureDirectory, withMcpClient } from "./mcp-test-helpers.js";

it.each([
  { name: "sample.srt", text: "1\n00:00:01,250 --> 00:00:02,750\n你好\n\n2\n00:00:03,000 --> 00:00:04,000\n世界\n",
    expected: [{ startMs: 1250, endMs: 2750, text: "你好" }, { startMs: 3000, endMs: 4000, text: "世界" }] },
  { name: "sample.vtt", text: "WEBVTT\n\n00:00:01.250 --> 00:00:02.750\n你好\n",
    expected: [{ startMs: 1250, endMs: 2750, text: "你好" }] },
  { name: "sample.json", text: JSON.stringify({ segments: [{ start: 1.25, end: 2.75, text: "你好" }] }),
    expected: [{ startMs: 1250, endMs: 2750, text: "你好" }] },
])("解析 $name 后保持毫秒时间轴和文本", ({ name, text, expected }) => withFixtureDirectory("transcript-", async directory => {
  const path = join(directory, name);
  await writeFile(path, text);
  await withMcpClient(async client => {
    const result = await client.callTool({ name: "parse_transcript", arguments: { path } });
    expect(result.structuredContent).toEqual({ segments: expected, count: expected.length });
  });
}));

it("读文件或解析失败时不把路径或原始 JSON 回显到宿主", () => withFixtureDirectory("transcript-", async directory => {
  const marker = "fixture-private-value";
  const malformedPath = join(directory, "malformed.json");
  await writeFile(malformedPath, `token=${marker}`);
  await withMcpClient(async client => {
    for (const path of [join(directory, `${marker}.srt`), malformedPath]) {
      const result = await client.callTool({ name: "parse_transcript", arguments: { path } });
      expect(result.isError).toBe(true);
      expect(JSON.stringify(result.content)).not.toContain(marker);
    }
  });
}));

it("拒绝倒序时间段，不让无效时间轴进入后续工具", () => {
  expect(segmentSchema.safeParse({ startMs: 2000, endMs: 1000, text: "bad" }).success).toBe(false);
});
