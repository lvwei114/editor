import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import AdmZip from "adm-zip";
import { expect, it } from "vitest";
import { extractCourseware } from "../src/core/courseware.js";
import { parseOoxmlPresentation } from "../src/core/ooxml-presentation.js";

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

it("从本地 PPTX 提取逐页 Markdown，不混淆相邻页或丢失讲者备注", async () => {
  const directory = await mkdtemp(join(tmpdir(), "video-note-courseware-"));
  try {
    const file = join(directory, "Lesson.PPTX");
    deck().writeZip(file);
    const [first, second] = extractCourseware(file).pages;
    expect(first.text).toMatch(/First & foremost[\s\S]+### Speaker Notes\s+Explain the proof/);
    expect(first.text).not.toContain("Second slide");
    expect(second.text).toContain("Second slide");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

it("PDF 尚未接入时显式报错而非返回空课件", () => {
  expect(() => extractCourseware("lesson.PDF")).toThrow(/PDF.*PPTX/);
});
