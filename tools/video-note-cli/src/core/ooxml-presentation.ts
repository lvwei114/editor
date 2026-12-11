import AdmZip from "adm-zip";
import { load, type CheerioAPI } from "cheerio/slim";
import { posix } from "node:path";

interface SlideImage {
  part: string;
  alt: string;
}

export interface PresentationSlide {
  number: number;
  title: string;
  body: string;
  notes: string;
  images: SlideImage[];
}

interface Presentation {
  slides: PresentationSlide[];
  readImage(part: string, maxBytes: number): Buffer | null;
}

function localName(name: string) {
  return name.slice(name.lastIndexOf(":") + 1);
}

function elements($: CheerioAPI, name: string) {
  return $.root()
    .find("*")
    .filter((_, node) => localName(node.name) === name);
}

function relatedPart(owner: string, target: string) {
  if (/^[\w+.-]+:|^\/\/|[?#]/.test(target)) return null;
  try {
    const decoded = decodeURIComponent(target).replaceAll("\\", "/");
    if (/^[\w+.-]+:|^\/\/|\0/.test(decoded)) return null;
    const part = posix.normalize(
      decoded.startsWith("/") ? decoded.slice(1) : posix.join(posix.dirname(owner), decoded)
    );
    return part.startsWith("../") ? null : part;
  } catch {
    return null;
  }
}

function readXml(zip: AdmZip, part: string) {
  const entry = zip.getEntry(part);
  if (!entry) return "";
  if (entry.header.size > 16 * 1024 * 1024)
    throw new Error(`演示文稿的 XML 部件超出大小限制：${part}`);
  return zip.readAsText(entry);
}

function relationships(zip: AdmZip, owner: string) {
  const xml = readXml(
    zip,
    posix.join(posix.dirname(owner), "_rels", `${posix.basename(owner)}.rels`)
  );
  const $ = load(xml, { xml: true });
  return new Map(
    elements($, "Relationship")
      .toArray()
      .flatMap(node => {
        const { Id, Type, Target, TargetMode } = node.attribs;
        const part =
          Target && TargetMode?.toLowerCase() !== "external" ? relatedPart(owner, Target) : null;
        return Id && Type && part ? [[Id, { type: posix.basename(Type), part }] as const] : [];
      })
  );
}

function relationId(attrs: Record<string, string>, name: string) {
  return Object.entries(attrs).find(([key]) => key.includes(":") && localName(key) === name)?.[1];
}

const escapeText = (text: string) => text.replace(/[\\`*_{}\[\]<>|]/g, "\\$&");

type XmlSelection = ReturnType<CheerioAPI>;

function child(selection: XmlSelection, name: string) {
  return selection
    .children()
    .filter((_, node) => localName(node.name) === name)
    .first();
}

function bulletKind(props: XmlSelection) {
  return props
    .children()
    .toArray()
    .map(node => localName(node.name))
    .find(name => ["buAutoNum", "buChar", "buBlip", "buNone"].includes(name));
}

function parsePart(
  xml: string,
  options: { notes?: boolean; layout?: CheerioAPI; master?: CheerioAPI } = {}
) {
  const { notes, layout, master } = options;
  const $ = load(xml, { xml: true });
  const within = (selection: ReturnType<CheerioAPI>, name: string) =>
    selection.find("*").filter((_, node) => localName(node.name) === name);
  const text = (selection: ReturnType<CheerioAPI>) =>
    within(selection, "t")
      .map((_, run) => $(run).text())
      .get()
      .join("")
      .trim();
  let title = "";
  const blocks: string[] = [];
  const tree = elements($, "spTree").first();
  const nodes = tree.find("*").filter((_, node) => ["sp", "tbl"].includes(localName(node.name)));
  nodes.each((_, node) => {
    const shape = $(node);
    if (localName(node.name) === "tbl") {
      const rows = within(shape, "tr")
        .toArray()
        .map(row =>
          $(row)
            .children()
            .filter((_, cell) => localName(cell.name) === "tc")
            .map((_, cell) =>
              within($(cell), "p")
                .map((_, paragraph) => escapeText(text($(paragraph))))
                .get()
                .join("<br>")
            )
            .get()
        );
      const width = Math.max(0, ...rows.map(row => row.length));
      if (width) {
        const asRow = (row: string[]) =>
          `| ${Array.from({ length: width }, (_, i) => row[i] ?? "").join(" | ")} |`;
        blocks.push(
          [
            asRow(rows[0]),
            asRow(Array<string>(width).fill("---")),
            ...rows.slice(1).map(asRow),
          ].join("\n")
        );
      }
      return;
    }
    const ph = within(shape, "ph").first();
    const layoutPh =
      layout && ph.length
        ? elements(layout, "ph")
            .filter((_, node) => (node.attribs.idx ?? "0") === (ph.attr("idx") ?? "0"))
            .first()
        : undefined;
    const placeholder =
      ph.attr("type") ?? layoutPh?.attr("type") ?? (ph.length ? "obj" : undefined);
    if (notes && placeholder && placeholder !== "body") return;
    const localStyle = child(child(shape, "txBody"), "lstStyle");
    const layoutShape = layoutPh
      ?.parents()
      .filter((_, node) => localName(node.name) === "sp")
      .first();
    const layoutStyle = layoutShape && child(child(layoutShape, "txBody"), "lstStyle");
    const masterBodyStyle =
      master && (placeholder === "body" || placeholder === "obj")
        ? elements(master, "bodyStyle").first()
        : undefined;
    const lines = within(shape, "p")
      .toArray()
      .map(paragraph => {
        const selection = $(paragraph);
        const value = text(selection);
        const props = child(selection, "pPr");
        const level = Math.min(8, Math.max(0, Number.parseInt(props.attr("lvl") ?? "0", 10) || 0));
        const levelName = `lvl${level + 1}pPr`;
        const bullet =
          bulletKind(props) ??
          [localStyle, layoutStyle, masterBodyStyle]
            .flatMap(style => (style ? [bulletKind(child(style, levelName))] : []))
            .find(kind => kind !== undefined);
        const marker = bullet === "buAutoNum" ? "1. " : bullet && bullet !== "buNone" ? "- " : "";
        return value
          ? { value, markdown: `${marker ? "  ".repeat(level) : ""}${marker}${escapeText(value)}` }
          : null;
      })
      .filter(line => line !== null);
    if (!lines.length) return;
    if (!notes && !title && (placeholder === "title" || placeholder === "ctrTitle")) {
      title = lines.map(line => line.value).join(" ");
    } else {
      blocks.push(lines.map(line => line.markdown).join("\n"));
    }
  });
  return { $, title, body: blocks.join("\n\n") };
}

/** Embedded image bytes stay in the package until a consumer requests them. */
export function parseOoxmlPresentation(file: string | Buffer): Presentation {
  const zip = new AdmZip(file);
  const owner = "ppt/presentation.xml";
  const $ = load(readXml(zip, owner), { xml: true });
  if (!elements($, "presentation").length) throw new Error("演示文稿缺少有效的 presentation.xml");
  const rels = relationships(zip, owner);
  const ids = elements($, "sldIdLst")
    .first()
    .children()
    .filter((_, node) => localName(node.name) === "sldId")
    .toArray();
  const styles = new Map<string, CheerioAPI>();
  const readStyle = (part: string | undefined) => {
    if (!part) return undefined;
    const existing = styles.get(part);
    if (existing) return existing;
    const style = load(readXml(zip, part), { xml: true });
    styles.set(part, style);
    return style;
  };
  const slides = ids.map((node, index) => {
    const number = index + 1;
    const relation = rels.get(relationId(node.attribs, "id") ?? "");
    if (relation?.type !== "slide" || !zip.getEntry(relation.part)) {
      throw new Error(`演示文稿缺少 Slide ${number} 的内容`);
    }
    const slideRels = relationships(zip, relation.part);
    const layoutPart = [...slideRels.values()].find(item => item.type === "slideLayout")?.part;
    const masterPart = layoutPart
      ? [...relationships(zip, layoutPart).values()].find(item => item.type === "slideMaster")?.part
      : undefined;
    const slide = parsePart(readXml(zip, relation.part), {
      layout: readStyle(layoutPart),
      master: readStyle(masterPart),
    });
    const notesPart = [...slideRels.values()].find(item => item.type === "notesSlide")?.part;
    const notes = notesPart ? parsePart(readXml(zip, notesPart), { notes: true }).body : "";
    const images = new Map<string, SlideImage>();
    elements(slide.$, "blip").each((_, blip) => {
      const image = slideRels.get(relationId(blip.attribs, "embed") ?? "");
      if (
        image?.type !== "image" ||
        !image.part.startsWith("ppt/media/") ||
        !zip.getEntry(image.part) ||
        images.has(image.part)
      )
        return;
      const pic = slide
        .$(blip)
        .parents()
        .filter((_, parent) => localName(parent.name) === "pic")
        .first();
      const attributes = pic
        .find("*")
        .filter((_, child) => localName(child.name) === "cNvPr")
        .first();
      images.set(image.part, { part: image.part, alt: attributes.attr("descr") ?? "" });
    });
    return { number, title: slide.title, body: slide.body, notes, images: [...images.values()] };
  });
  const imageParts = new Set(slides.flatMap(slide => slide.images.map(image => image.part)));
  return {
    slides,
    readImage(part, maxBytes) {
      if (!imageParts.has(part)) return null;
      const entry = zip.getEntry(part);
      return entry && entry.header.size <= maxBytes ? zip.readFile(entry) : null;
    },
  };
}

export function slideToMarkdown(slide: PresentationSlide): string {
  return [
    `## Slide ${slide.number}${slide.title ? ` — ${escapeText(slide.title)}` : ""}`,
    slide.body,
    ...slide.images.filter(image => image.alt.trim()).map(image => `> ${escapeText(image.alt)}`),
    slide.notes && `### Speaker Notes\n\n${slide.notes}`,
  ]
    .filter(Boolean)
    .join("\n\n");
}
