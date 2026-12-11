import { expect, it } from "vitest";
import { parseTranscript } from "../src/core/transcript.js";

it("SRT 支持 BOM、CRLF 和多行文本，按原始时间排序", () => {
  const content = [
    "\uFEFF1",
    "01:02:03,045 --> 01:02:04,500",
    "<i>第一行</i>",
    "第二行 &amp; 例子",
    "",
    "2",
    "00:00:01,500 --> 00:00:02,000",
    "先出现",
  ].join("\r\n");
  expect(parseTranscript(content, "lesson.SRT")).toEqual([
    { startMs: 1500, endMs: 2000, text: "先出现" },
    { startMs: 3_723_045, endMs: 3_724_500, text: "第一行\n第二行 & 例子" },
  ]);
});

it("WebVTT 不把元数据和注释误读为字幕，支持 cue ID 与时间行设置", () => {
  const content = [
    "WEBVTT - lecture\nKind: captions",
    "NOTE comment\n00:00.000 --> 00:01.000\n不是字幕",
    "STYLE\n::cue { color: yellow }",
    "REGION\nid:region1",
    "NOTEworthy\n00:00.250 --> 00:01.500 align:start line:90%\n<v 老师>例子<br>结论</v>",
    "STYLE\n00:01.500 --> 00:02.000\n这是 cue ID 而非样式块",
  ].join("\n\n");
  expect(parseTranscript(content, "lesson.vtt")).toEqual([
    { startMs: 250, endMs: 1500, text: "例子\n结论" },
    { startMs: 1500, endMs: 2000, text: "这是 cue ID 而非样式块" },
  ]);
});

it("无效时间及空白 cue 不产出段落，也不吞掉后续合法字幕", () => {
  const content = [
    "1\n00:61:00,000 --> 00:61:01,000\n无效分钟",
    "2\n00:00:01,000 --> invalid\n无效结束",
    "3\n00:00:05,000 --> 00:00:03,000\n倒序",
    "4\n00:00:06,000 --> 00:00:06,000\n空区间",
    "5\n00:00:08,000 --> 00:00:09,000\n<i>&nbsp;</i>",
    "6\n00:00:10,000 --> 00:00:12,000\n末句",
  ].join("\n\n");
  expect(parseTranscript(content, "lesson.srt")).toEqual([
    { startMs: 10_000, endMs: 12_000, text: "末句" },
  ]);
  expect(parseTranscript("WEBVTT\n\n", "empty.vtt")).toEqual([]);
});

it("Whisper 秒数转换为整数毫秒，不接受字符串时间、负时间和空文本", () => {
  const content = JSON.stringify({
    segments: [
      { start: 2.1256, end: 4.004, text: "  后一句  " },
      { start: 0, end: 1.2, text: "前一句" },
      { start: "0", end: 1, text: "坏类型" },
      { start: -0.0001, end: 0.2, text: "负时间" },
      { start: 9, end: 8, text: "倒序" },
      { start: 1, end: 2, text: "\n\t " },
      null,
    ],
  });
  expect(parseTranscript(content, "whisper.json")).toEqual([
    { startMs: 0, endMs: 1200, text: "前一句" },
    { startMs: 2126, endMs: 4004, text: "后一句" },
  ]);
});

it("区分合法的空 Whisper 转录与损坏或未分段的 JSON", () => {
  expect(parseTranscript('{"segments":[]}', "empty.json")).toEqual([]);
  expect(() => parseTranscript('{"segments":[', "bad.json")).toThrow(SyntaxError);
  expect(() => parseTranscript('{"text":"without timestamps"}', "bad.json")).toThrow(/segments/);
});
