import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { extractCourseware } from "../src/core/courseware.js";
import { parseOoxmlPresentation } from "../src/core/ooxml-presentation.js";

import { deck } from "./courseware-fixtures.js";

it("遵循演示顺序，保留正文和讲者备注，媒体关系只读取包内去重的原始字节", () => {
  const presentation = parseOoxmlPresentation(deck().toBuffer());
  expect(presentation.slides.map(slide => slide.title)).toEqual([
    "First & foremost",
    "Second slide",
  ]);
  const [first] = presentation.slides;
  expect(first.body).toContain("- A point");
  expect(first.body).toContain("1. An inherited numbered item\nExplicitly plain");
  expect(first.body).toContain("| x \\| y |");
  expect(first.notes).toBe("Explain the proof");
  expect(first.images).toEqual([{ part: "ppt/media/flow diagram.png", alt: "Flow diagram" }]);
  expect(presentation.readImage(first.images[0].part, 3)).toEqual(Buffer.from([1, 4, 9]));
  expect(presentation.readImage(first.images[0].part, 2)).toBeNull();
});

it("从本地 PPTX 提取逐页 Markdown，不混淆相邻页或丢失讲者备注", async () => {
  const directory = await mkdtemp(join(tmpdir(), "video-note-courseware-"));
  try {
    const file = join(directory, "Lesson.PPTX");
    deck().writeZip(file);
    const [first, second] = await extractCourseware(file, new AbortController().signal);
    expect(first.text).toMatch(/First & foremost[\s\S]+### Speaker Notes\s+Explain the proof/);
    expect(first.text).not.toContain("Second slide");
    expect(second.text).toContain("Second slide");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
