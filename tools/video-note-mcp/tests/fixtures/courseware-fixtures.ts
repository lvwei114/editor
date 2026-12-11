import AdmZip from "adm-zip";

export function deck(image: Buffer = Buffer.from([1, 4, 9])) {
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
  zip.addFile("ppt/media/flow diagram.png", image);
  return zip;
}

export function pdfFixture(...pageStreams: string[]) {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Count ${pageStreams.length} /Kids [${pageStreams.map((_, index) => `${4 + index * 2} 0 R`).join(" ")}] >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  for (const stream of pageStreams) {
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << /Font << /F1 3 0 R >> >> /Contents ${objects.length + 2} 0 R >>`,
      `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,
    );
  }
  let file = "%PDF-1.4\n";
  const offsets: number[] = [0];
  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(file));
    file += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = Buffer.byteLength(file);
  file += `xref\n0 ${offsets.length}\n0000000000 65535 f \n`;
  file += offsets.slice(1).map(offset => `${String(offset).padStart(10, "0")} 00000 n \n`).join("");
  return `${file}trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
}
