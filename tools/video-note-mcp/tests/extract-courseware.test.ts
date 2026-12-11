import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import { expect, it } from "vitest";
import { deck, pdfFixture } from "./fixtures/courseware-fixtures.js";
import { withFixtureDirectory, withMcpClient } from "./mcp-test-helpers.js";

it("无文本层的 PDF 被标记为扫描件，带降级说明而非静默返回空页", () => withFixtureDirectory("courseware-", async directory => {
  const path = join(directory, "scanned.pdf");
  await writeFile(path, pdfFixture("0 0 10 10 re f"));
  await withMcpClient(async client => {
    const result = await client.callTool({ name: "extract_courseware", arguments: { path } });
    expect(result.structuredContent).toEqual({ pages: [], scanned: true, notice: expect.stringMatching(/\S/) });
    expect(result.content).toEqual([{ type: "text", text: expect.stringMatching(/\S/) }]);
  });
}));

it("有文本层的 PDF 返回可引用的文字页，不标记为扫描件", () => withFixtureDirectory("courseware-", async directory => {
  const path = join(directory, "text.pdf");
  await writeFile(path, pdfFixture("BT /F1 12 Tf 10 100 Td (Proof) Tj ET"));
  await withMcpClient(async client => {
    const result = await client.callTool({ name: "extract_courseware", arguments: { path } });
    expect(result.structuredContent).toMatchObject({
      pages: [{ label: expect.stringMatching(/\S/), text: expect.stringContaining("Proof") }],
    });
    expect(result.structuredContent).not.toMatchObject({ scanned: true });
  });
}));

it("PPTX 仅在请求时返回嵌入图片，并保留可引用的正文", () => withFixtureDirectory("courseware-", async directory => {
  const path = join(directory, "slides.pptx");
  const png = await sharp({ create: { width: 16, height: 16, channels: 3, background: "white" } }).png().toBuffer();
  await writeFile(path, deck(png).toBuffer());
  await withMcpClient(async client => {
    const textOnly = await client.callTool({ name: "extract_courseware", arguments: { path } });
    const withImages = await client.callTool({ name: "extract_courseware", arguments: { path, includeImages: true } });
    const pages = expect.arrayContaining([{ label: expect.stringMatching(/\S/), text: expect.stringContaining("First & foremost") }]);
    expect(textOnly.structuredContent).toMatchObject({ pages });
    expect(textOnly.structuredContent).not.toHaveProperty("images.0");
    expect(withImages.structuredContent).toMatchObject({
      pages,
      images: [{ label: expect.stringMatching(/\S/), dataUrl: expect.stringMatching(/^data:image\/jpeg;base64,\S+$/) }],
    });
  });
}));
