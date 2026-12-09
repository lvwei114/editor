// @vitest-environment node
import { afterEach, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import AdmZip from "adm-zip";
import { chunkPresentation } from "../vibe-learning-index-queue/presentation-index";
import { parseOoxmlPresentation, slideToMarkdown } from "../ooxml-presentation";
import { convertDocumentToMarkdown } from "../markitdown-node";

const workspaces: string[] = [];
afterEach(() => {
  for (const path of workspaces.splice(0)) rmSync(path, { recursive: true, force: true });
});

function deck() {
  const zip = new AdmZip();
  const put = (name: string, xml: string) => zip.addFile(name, Buffer.from(xml));
  const rel = (id: string, type: string, target: string, extra = "") =>
    `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${target}" ${extra}/>`;
  const rels = (...items: string[]) =>
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items.join("")}</Relationships>`;
  const paragraph = (value: string, props = "") =>
    `<a:p>${props}<a:r><a:t>${value}</a:t></a:r></a:p>`;
  const shape = (paragraphs: string, placeholder?: string) =>
    `<p:sp>${placeholder ? `<p:nvSpPr><p:nvPr><p:ph type="${placeholder}"/></p:nvPr></p:nvSpPr>` : ""}<p:txBody>${paragraphs}</p:txBody></p:sp>`;
  const wrap = (tag: string, content: string) =>
    `<p:${tag} xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><p:cSld><p:spTree>${content}</p:spTree></p:cSld></p:${tag}>`;
  const picture = (id: string) =>
    `<p:pic><p:nvPicPr><p:cNvPr descr="Flow diagram"/></p:nvPicPr><p:blipFill><a:blip r:embed="${id}"/></p:blipFill></p:pic>`;
  put(
    "ppt/presentation.xml",
    `<x:presentation xmlns:x="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:ref="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><x:sldIdLst><x:sldId id="257" ref:id="second"/><x:sldId id="256" ref:id="first"/></x:sldIdLst></x:presentation>`
  );
  put(
    "ppt/_rels/presentation.xml.rels",
    rels(
      rel("first", "slide", "slides/slide1.xml"),
      rel("second", "slide", "/ppt/slides/slide2.xml")
    )
  );
  put("ppt/slides/slide1.xml", wrap("sld", shape(paragraph("Second slide"), "title")));
  put(
    "ppt/slides/slide2.xml",
    wrap(
      "sld",
      shape(paragraph("First &amp; foremost"), "ctrTitle") +
        shape(paragraph("A point", "<a:pPr><a:buChar char='•'/></a:pPr>")) +
        shape(
          paragraph("An inherited numbered item") +
            paragraph("Explicitly plain", "<a:pPr><a:buNone/></a:pPr>"),
          "body"
        ) +
        `<p:graphicFrame><a:tbl><a:tr><a:tc><a:txBody>${paragraph("Result")}</a:txBody></a:tc></a:tr><a:tr><a:tc><a:txBody>${paragraph("x | y")}</a:txBody></a:tc></a:tr></a:tbl></p:graphicFrame>` +
        picture("img1") +
        picture("img2") +
        picture("external")
    )
  );
  put(
    "ppt/slides/_rels/slide2.xml.rels",
    rels(
      rel("img1", "image", "../media/flow%20diagram.png"),
      rel("img2", "image", "/ppt/media/flow%20diagram.png"),
      rel("external", "image", "https://example.com/image.png", 'TargetMode="External"'),
      rel("notes", "notesSlide", "../notesSlides/notesSlide5.xml"),
      rel("layout", "slideLayout", "../slideLayouts/slideLayout1.xml")
    )
  );
  put(
    "ppt/notesSlides/notesSlide5.xml",
    wrap(
      "notes",
      shape(paragraph("Ignore page number"), "sldNum") +
        shape(paragraph("Explain the proof"), "body")
    )
  );
  put("ppt/slideLayouts/slideLayout1.xml", wrap("sldLayout", ""));
  put(
    "ppt/slideLayouts/_rels/slideLayout1.xml.rels",
    rels(rel("master", "slideMaster", "../slideMasters/slideMaster1.xml"))
  );
  put(
    "ppt/slideMasters/slideMaster1.xml",
    wrap("sldMaster", "").replace(
      "</p:sldMaster>",
      '<p:txStyles><p:bodyStyle><a:lvl1pPr><a:buAutoNum type="arabicPeriod"/></a:lvl1pPr></p:bodyStyle></p:txStyles></p:sldMaster>'
    )
  );
  zip.addFile("ppt/media/flow diagram.png", Buffer.from([1, 4, 9]));
  return zip;
}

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

it("转换以原文件名识别 OOXML 放映格式，并输出逐页标题和备注", async () => {
  const dir = mkdtempSync(join(tmpdir(), "tau-ooxml-"));
  workspaces.push(dir);
  const path = join(dir, "input.tmp");
  deck().writeZip(path);
  const result = await convertDocumentToMarkdown(path, "Lesson.PPSM");
  expect(result.success).toBe(true);
  expect(result.title).toBe("Lesson");
  expect(result.textContent).toMatch(
    /## Slide 1[^\n]+First & foremost[\s\S]+### Speaker Notes\s+Explain the proof[\s\S]+## Slide 2[^\n]+Second slide/
  );
});

it("slide citations read the original range without mixing adjacent short slides", () => {
  const { slides } = parseOoxmlPresentation(deck().toBuffer());
  const markdown = ["# Lecture", ...slides.map(slideToMarkdown)].join("\n\n");
  const chunks = chunkPresentation(markdown);
  const first = chunks.find(chunk => chunk.text.includes("Explain the proof"));
  const second = chunks.find(chunk => chunk.text.includes("Second slide"));
  expect(first?.headingPath).toContain("Slide 1");
  expect(second?.headingPath).toContain("Slide 2");
  expect(first?.text).not.toContain("Second slide");
  for (const { text, startOffset, endOffset, startLine } of chunks) {
    expect(markdown.slice(startOffset, endOffset)).toBe(text);
    expect(markdown.split("\n")[startLine - 1]).toBe(text.split("\n")[0]);
  }
});
