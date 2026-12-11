import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { sampleVideoFrames } from "../src/core/frame-sampling.js";
import type { ChatContent } from "../src/core/llm.js";
import { organizeVideoNotes, type OrganizeVideoNotesOptions } from "../src/core/pipeline.js";

import { deck, pdfFixture } from "./courseware-fixtures.js";

vi.mock("../src/core/frame-sampling.js", () => ({ sampleVideoFrames: vi.fn() }));

let directory: string;
const frame = { atMs: 0, dataUrl: "data:image/jpeg;base64,AA==" };
const organizer = { baseUrl: "https://writing.test/v1", model: "author" };
const vision = { baseUrl: "https://vision.test/v1", model: "observer", input: ["image"] as const };

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "video-note-pipeline-"));
  await writeFile(join(directory, "lesson.mp4"), "stub media");
  vi.mocked(sampleVideoFrames).mockReset();
  vi.mocked(sampleVideoFrames).mockResolvedValue([[frame]]);
});
afterEach(async () => {
  vi.unstubAllGlobals();
  await rm(directory, { recursive: true, force: true });
});

function run(options: Partial<OrganizeVideoNotesOptions> = {}) {
  return organizeVideoNotes({
    videoPath: join(directory, "lesson.mp4"),
    organizer,
    signal: new AbortController().signal,
    ...options,
  });
}

async function captions(...paragraphs: string[]) {
  await writeFile(join(directory, "lesson.srt"), paragraphs.map((text, index) =>
    `${index + 1}\n00:0${index}:00,000 --> 00:0${index}:01,000\n${text}`
  ).join("\n\n"));
}

function modelServer(respond: (model: string, input: string, requestIndex: number) => string) {
  const requests: { host: string; model: string; input: string; images: string[] }[] = [];
  const fetch = vi.fn((url: URL, init: RequestInit) => {
    const body: { model: string; messages: [{ content: string }, { content: ChatContent[] }] } = JSON.parse(String(init.body));
    const { model } = body;
    const content = body.messages[1].content;
    const input = content.flatMap(part => part.type === "text" ? [part.text] : []).join("\n");
    const images = content.flatMap(part => part.type === "image_url" ? [part.image_url.url] : []);
    requests.push({ host: url.hostname, model, input, images });
    const text = respond(model, input, requests.length - 1);
    return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\ndata: [DONE]\n\n`);
  });
  vi.stubGlobal("fetch", fetch);
  return { fetch, requests };
}

it("字幕缺失时前置失败，不读取坏课件、不抽帧、不请求模型", async () => {
  const { fetch } = modelServer(() => "unexpected");
  const notice = vi.fn();
  const progress = vi.fn();
  await expect(run({
    organizer: { ...organizer, input: ["image"] },
    coursewarePath: join(directory, "missing.pptx"),
    onNotice: notice,
    onProgress: progress,
  })).rejects.toMatchObject({ code: "transcript" });
  expect(notice).not.toHaveBeenCalled();
  expect(progress).not.toHaveBeenCalled();
  expect(sampleVideoFrames).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});

it("auto 优先给支持图片的写作模型直传带时间戳的帧，并保留 FFmpeg 路径配置", async () => {
  await captions("字幕里的课程重点");
  const { requests } = modelServer(() => ':::info{title="复习"}\n练习内容\n:::');
  const progress: string[] = [];
  const output = await run({
    organizer: { ...organizer, input: ["image"] },
    vision,
    ffmpegPath: "ffmpeg-custom",
    onProgress: event => { if ("delta" in event && event.delta) progress.push(event.delta); },
  });
  expect(sampleVideoFrames).toHaveBeenCalledWith(expect.any(String), expect.any(Array), expect.any(AbortSignal), { ffmpegPath: "ffmpeg-custom" });
  expect(requests).toMatchObject([{ model: "author", images: [frame.dataUrl], input: expect.stringContaining("[00:00:00]") }]);
  expect(output).toContain("> [!NOTE]");
  expect(output).toContain("> 练习内容");
  expect(progress.join("")).toContain("练习内容");
});

it.each(["auto", "describe"] as const)("%s 使用独立视觉服务描述画面时，写作请求仅携带描述和字幕", async (mode) => {
  await captions("字幕中的定义");
  const note = ':::info{title="定义"}\n最终结果\n:::';
  const visualEvidence = "白板示例：a → b [00:00:00]";
  const { requests } = modelServer(model => model === "observer" ? visualEvidence : note);
  await expect(run({
    vision,
    visionMode: mode,
    organizer: mode === "describe" ? { ...organizer, input: ["image"] } : organizer,
    format: "tau",
  })).resolves.toBe(note);
  expect(requests).toMatchObject([
    { host: "vision.test", model: "observer", images: [frame.dataUrl] },
    { host: "writing.test", model: "author", images: [] },
  ]);
  expect(requests[1].input).toContain(visualEvidence);
  expect(requests[1].input).toContain("字幕中的定义");
});

it.each(["pptx", "pdf"])("无法使用的 %s 课件只产生提示，字幕模式继续生成并不抽帧", async extension => {
  await captions("仍然可用的字幕");
  const badDeck = join(directory, `bad.${extension}`);
  await writeFile(badDeck, "broken");
  const notice = vi.fn();
  const { requests } = modelServer(() => "仅根据字幕完成");
  await expect(run({
    organizer: { ...organizer, input: ["image"] },
    vision,
    visionMode: "transcript",
    coursewarePath: badDeck,
    onNotice: notice,
  })).resolves.toBe("仅根据字幕完成");
  expect(notice).toHaveBeenCalledWith(expect.objectContaining({ code: "courseware-unavailable" }));
  expect(sampleVideoFrames).not.toHaveBeenCalled();
  expect(requests).toMatchObject([{ model: "author", images: [], input: expect.stringContaining("仍然可用的字幕") }]);
});

it("长字幕的分段草稿超预算时，先压缩成可归并输入再产出最终笔记", async () => {
  await captions("甲".repeat(17_000), "乙".repeat(17_000));
  const { requests } = modelServer((_model, _input, index) => [
    "甲".repeat(23_000), "乙".repeat(23_000), "甲段压缩", "乙段压缩", "最终合并",
  ][index]);
  await expect(run()).resolves.toBe("最终合并");
  expect(requests.at(-1)?.input).toContain("甲段压缩");
  expect(requests.at(-1)?.input).toContain("乙段压缩");
});

it.each([
  ["merge-no-progress", 0, 2],
  ["merge-limit", 1, 6],
] as const)("遇到 %s 时停止压缩，且分段草稿已交给调用方保存", async (code, shrink, expectedCalls) => {
  await captions("甲".repeat(17_000), "乙".repeat(17_000));
  const { requests } = modelServer((_model, input, index) => {
    if (index < 2) return (index === 0 ? "甲" : "乙").repeat(23_000);
    const body = /[甲乙]{20,}/.exec(input)?.[0] ?? "";
    return shrink ? body.slice(0, -shrink) : body;
  });
  const drafts: string[] = [];
  await expect(run({ onDraft: ({ markdown }) => { drafts.push(markdown); } })).rejects.toMatchObject({ code });
  expect(drafts).toEqual(["甲".repeat(23_000), "乙".repeat(23_000)]);
  expect(requests.slice(drafts.length)).toHaveLength(expectedCalls);
});

it("单份草稿已超过输入预算时，不把它送进归并请求", async () => {
  await captions("甲".repeat(17_000), "乙".repeat(17_000));
  const { requests } = modelServer((_model, _input, index) => index ? "乙" : "甲".repeat(42_001));
  await expect(run()).rejects.toMatchObject({ code: "merge-limit" });
  expect(requests).toHaveLength(2);
});

it("PDFium 读取有文本层的页面并将对应页内容交给写作模型", async () => {
  await captions("The algebra definition");
  const coursewarePath = join(directory, "lesson.pdf");
  await writeFile(coursewarePath, pdfFixture("", "BT /F1 12 Tf 10 80 Td (Algebra reference) Tj ET"));
  const { requests } = modelServer(() => "Note based on the lesson");
  await run({ coursewarePath });
  expect(requests[0].input).toMatch(/PDF 第 2 页[\s\S]+Algebra reference/);
});

it("只有图像、无文本层的 PDF 单独告警并继续用字幕生成笔记", async () => {
  await captions("仍然使用字幕");
  const coursewarePath = join(directory, "scan.pdf");
  await writeFile(coursewarePath, pdfFixture("q 50 0 0 50 0 0 cm BI /W 1 /H 1 /CS /G /BPC 8 ID x EI Q"));
  const notice = vi.fn();
  const { requests } = modelServer(() => "不因扫描件中止");
  await run({ coursewarePath, onNotice: notice });
  expect(notice).toHaveBeenCalledWith(expect.objectContaining({ code: "courseware-no-text" }));
  expect(requests[0].input).toContain("仍然使用字幕");
});

it.each(["auto", "describe", "transcript"] as const)("PPTX 附图在 %s 模式下只发送给相应模型", async visionMode => {
  await captions("Explain the proof");
  vi.mocked(sampleVideoFrames).mockResolvedValue([[]]);
  const png = await sharp({ create: { width: 4, height: 4, channels: 3, background: "#bbbbbb" } }).png().toBuffer();
  const coursewarePath = join(directory, "lesson.pptx");
  await writeFile(coursewarePath, deck(png).toBuffer());
  const detail = "Flow chart depicts a proof";
  const { requests } = modelServer(model => model === "observer" ? detail : "完整笔记");
  await run({ coursewarePath, vision, organizer: { ...organizer, input: ["image"] }, visionMode });
  const writing = requests.at(-1)!;
  expect(writing.model).toBe("author");
  expect(writing.input).toContain("Explain the proof");
  if (visionMode === "transcript") {
    expect(requests).toHaveLength(1);
    expect(writing.images).toEqual([]);
    return;
  }
  expect(requests[0].images).toEqual([expect.stringMatching(/^data:image\/jpeg;base64,/)]);
  if (visionMode === "describe") {
    expect(requests[0].model).toBe("observer");
    expect(writing.images).toEqual([]);
    expect(writing.input).toContain(detail);
  } else {
    expect(requests).toHaveLength(1);
  }
});
