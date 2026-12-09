import type { Descendant } from "slate";
import { expect, it, vi } from "vitest";
import { htmlSerializerRegistry } from "..";
import { buildBatchEpubPayload, buildBatchPdfPayload } from "../../batch-export";
import { buildEpubExportPayloadFromSlate } from "../../epub-export";
import { processEpubAssets } from "../../epub-export/assets";
import { buildPdfHtml } from "../../pdf-html-builder";

vi.mock("@/services/editorKit", () => ({ getContentKit: () => ({ extensions: [] }) }));

const parse = (html: string) => {
  const template = document.createElement("template");
  template.innerHTML = html;
  return template.content;
};

it("exports the screenshot and caption without treating URL or caption content as markup", async () => {
  const url = 'https://example.test/frame.png?q="/><img src=x>&part=2';
  const caption = '<b>clip</b> & "comment"';
  const html = await htmlSerializerRegistry.serializeAsync([
    {
      type: "video-screenshot",
      time: 64.9,
      url,
      caption,
      children: [{ type: "formatted", text: "" }],
    },
    {
      type: "paragraph",
      children: [
        { type: "formatted", text: "Jump " },
        { type: "video-timestamp", time: 3661, children: [{ type: "formatted", text: "" }] },
      ],
    },
  ]);
  const fragment = parse(html);
  expect(fragment.querySelector("figure > img")?.getAttribute("src")).toBe(url);
  expect(fragment.querySelector("figure > img")?.getAttribute("alt")).toBe(`[01:04] ${caption}`);
  expect(fragment.querySelector("figcaption")?.textContent).toBe(`[01:04] ${caption}`);
  expect(fragment.querySelector("figcaption b")).toBeNull();
  expect(fragment.querySelector("p > span")?.textContent).toBe("[01:01:01]");
});

it("keeps the caption when the screenshot was missing or could not be inlined for PDF", async () => {
  for (const url of ["", "~/.editor/resources/missing.png", "data:text/html,unsupported"]) {
    const html = await htmlSerializerRegistry.serializeAsync(
      [
        {
          type: "video-screenshot",
          time: 7,
          url,
          caption: "Clip",
          children: [{ type: "formatted", text: "" }],
        },
      ],
      { localImagesInlined: true }
    );
    const fragment = parse(html);
    expect(fragment.querySelector("img")).toBeNull();
    expect(fragment.querySelector("figcaption")?.textContent).toBe("[00:07] Clip");
  }
});

it("keeps local screenshot paths available to the EPUB image packager", async () => {
  const html = await htmlSerializerRegistry.serializeAsync([
    {
      type: "video-screenshot",
      time: 9,
      caption: "Review",
      url: "~/.editor/resources/frame.png",
      children: [{ type: "formatted", text: "" }],
    },
  ]);
  const expectedBytes = new Uint8Array([137, 80, 78, 71]);
  const result = await processEpubAssets(
    { chapters: [{ id: "chapter", title: "Chapter", xhtml: html }] },
    {
      resolveLocalMediaPath: async path =>
        path === "~/.editor/resources/frame.png" ? "/mock/frame.png" : path,
      readBinaryFile: async path => {
        if (path !== "/mock/frame.png") throw new Error("Screenshot unavailable");
        return expectedBytes;
      },
      remoteResourceToLocal: vi.fn(),
    }
  );
  const fragment = parse(result.chapters[0].xhtml);
  expect(result.assets[0]?.bytes).toEqual(expectedBytes);
  expect(fragment.querySelector("img")?.getAttribute("src")).toBe(
    `../assets/${result.assets[0]?.fileName}`
  );
  expect(fragment.querySelector("figcaption")?.textContent).toBe("[00:09] Review");
});

const timestampDoc: Descendant[] = [
  {
    type: "paragraph",
    children: [
      { type: "formatted", text: "核心推导 " },
      { type: "video-timestamp", time: 3723, children: [{ type: "formatted", text: "" }] },
      { type: "formatted", text: "，重点复习 " },
      { type: "video-timestamp", time: 12, children: [{ type: "formatted", text: "" }] },
      { type: "formatted", text: " 与例题 " },
      { type: "video-timestamp", time: 45, children: [{ type: "formatted", text: "" }] },
      { type: "formatted", text: "\uFEFF" },
    ],
  },
  {
    type: "paragraph",
    children: [
      { type: "formatted", text: "\uFEFF" },
      { type: "video-timestamp", time: 90, children: [{ type: "formatted", text: "" }] },
      { type: "formatted", text: "\uFEFF" },
    ],
  },
  {
    type: "paragraph",
    children: [{ type: "formatted", text: "" }],
  },
  {
    type: "video-screenshot",
    time: 64.9,
    url: "data:image/png;base64,iVBORw0KGgo=",
    caption: "关键板书",
    children: [{ type: "formatted", text: "" }],
  },
  {
    type: "table",
    children: [
      {
        type: "table-row",
        children: [
          {
            type: "table-cell",
            children: [
              { type: "video-timestamp", time: 5, children: [{ type: "formatted", text: "" }] },
            ],
          },
          {
            type: "table-cell",
            children: [{ type: "formatted", text: "结论" }],
          },
        ],
      },
    ],
  },
] as unknown as Descendant[];

it("omits video timestamps and cleans residual spacing when exporting single PDF and EPUB", async () => {
  const { html } = await buildPdfHtml({ content: timestampDoc, title: "课程笔记" });
  const pdf = parse(html);
  expect(pdf.textContent).not.toMatch(/\[\d{2}:\d{2}(?::\d{2})?\]/);
  expect(pdf.textContent).not.toContain("\uFEFF");
  expect(Array.from(pdf.querySelectorAll("p"), node => node.textContent)).toEqual([
    "核心推导，重点复习 与例题",
    "",
  ]);
  expect(pdf.querySelector("figure > img")?.getAttribute("alt")).toBe("关键板书");
  expect(pdf.querySelector("figcaption")?.textContent).toBe("关键板书");
  expect(pdf.querySelectorAll("td")).toHaveLength(2);

  const epub = await buildEpubExportPayloadFromSlate({
    content: timestampDoc,
    metadata: { title: "课程笔记", author: "作者", language: "zh-CN", description: "" },
  });
  const epubFragment = parse(epub.payload.chapters.map(c => c.xhtml).join("\n"));
  expect(epubFragment.textContent).not.toMatch(/\[\d{2}:\d{2}(?::\d{2})?\]/);
  expect(epubFragment.textContent).not.toContain("\uFEFF");
  expect(Array.from(epubFragment.querySelectorAll("p"), node => node.textContent)).toEqual([
    "核心推导，重点复习 与例题",
    "",
  ]);
  expect(epubFragment.querySelector("figcaption")?.textContent).toBe("关键板书");
});

it("omits video timestamps when exporting batch PDF and EPUB", async () => {
  const chapters = [{ id: 1, title: "第一章", depth: 0, content: timestampDoc }];
  const rule = { asHeading: true, headingLevel: 1 as const, pageBreak: false };

  const pdfPayload = await buildBatchPdfPayload({ chapters, title: "合集", rule });
  const batchPdf = parse(pdfPayload.html);
  expect(batchPdf.textContent).not.toMatch(/\[\d{2}:\d{2}(?::\d{2})?\]/);
  expect(batchPdf.textContent).not.toContain("\uFEFF");
  expect(batchPdf.querySelector("p")?.textContent).toBe("核心推导，重点复习 与例题");

  const { payload: epubPayload } = await buildBatchEpubPayload({
    chapters,
    metadata: { title: "合集", author: "作者", language: "zh-CN", description: "" },
    rule,
  });
  const batchEpub = parse(epubPayload.chapters.map(c => c.xhtml).join("\n"));
  expect(batchEpub.textContent).not.toMatch(/\[\d{2}:\d{2}(?::\d{2})?\]/);
  expect(batchEpub.textContent).not.toContain("\uFEFF");
  expect(batchEpub.querySelector("p")?.textContent).toBe("核心推导，重点复习 与例题");
});
