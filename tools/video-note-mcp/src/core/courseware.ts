import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { extname } from "node:path";
import type { LocalEngine } from "@embedpdf/engine";
import sharp from "sharp";
import { parseOoxmlPresentation, slideToMarkdown } from "./ooxml-presentation.js";

interface CoursewareImage {
  part: string;
  read: () => Buffer | null;
}

export interface CoursewarePage {
  label: string;
  text: string;
  images?: CoursewareImage[];
}

export class ScannedCoursewareError extends Error {}

let pdfEngine: Promise<LocalEngine> | undefined;

async function loadPdfEngine() {
  const require = createRequire(import.meta.url);
  const fromEngine = createRequire(require.resolve("@embedpdf/engine/package.json"));
  const wasmPath = fromEngine.resolve("@embedpdf/engine-runtime-wasm32/embedpdf.wasm");
  const [{ localEngine }, wasmBinary] = await Promise.all([import("@embedpdf/engine"), readFile(wasmPath)]);
  return localEngine({ runtime: { prefer: "wasm", wasmBinary: new Uint8Array(wasmBinary) } });
}

async function extractPdf(filePath: string, signal: AbortSignal): Promise<CoursewarePage[]> {
  const bytes = await readFile(filePath, { signal });
  pdfEngine ??= loadPdfEngine().catch(error => {
    pdfEngine = undefined;
    throw error;
  });
  const engine = await pdfEngine;
  signal.throwIfAborted();
  const doc = await engine.open({ kind: "bytes", bytes: new Uint8Array(bytes) });
  try {
    const { pages: pageList } = await doc.pages.list();
    const pages: CoursewarePage[] = [];
    for (const [index, page] of pageList.entries()) {
      signal.throwIfAborted();
      const { text } = await doc.page(page.ref).text.get();
      const content = text.replace(/\r\n?/g, "\n").trim();
      const label = `PDF 第 ${index + 1} 页`;
      if (content) pages.push({ label, text: `## ${label}\n\n${content}` });
    }
    signal.throwIfAborted();
    if (!pages.length) throw new ScannedCoursewareError("PDF 没有可提取的文本层。");
    return pages;
  } finally {
    await doc.close();
  }
}

export async function extractCourseware(filePath: string, signal: AbortSignal): Promise<CoursewarePage[]> {
  signal.throwIfAborted();
  const extension = extname(filePath).toLowerCase();
  if (extension === ".pdf") return extractPdf(filePath, signal);
  if (extension !== ".pptx") throw new Error(`不支持的课件格式：${extension || "无扩展名"}`);
  const deck = parseOoxmlPresentation(await readFile(filePath, { signal }));
  return deck.slides.map(slide => ({
    label: `Slide ${slide.number}`,
    text: slideToMarkdown(slide),
    images: slide.images.map(({ part }) => ({ part, read: () => deck.readImage(part, 8 * 1024 * 1024) })),
  }));
}

export async function coursewareImagesFor(pages: readonly CoursewarePage[], signal: AbortSignal) {
  const images: { label: string; dataUrl: string }[] = [];
  const seen = new Set<string>();
  for (const page of pages) {
    for (const image of page.images ?? []) {
      signal.throwIfAborted();
      if (seen.has(image.part)) continue;
      seen.add(image.part);
      try {
        const bytes = image.read();
        if (!bytes) continue;
        const jpeg = await sharp(bytes, { limitInputPixels: 32_000_000 }).rotate()
          .resize({ width: 1280, height: 1280, fit: "inside", withoutEnlargement: true })
          .flatten({ background: "white" }).jpeg({ quality: 85 }).toBuffer();
        images.push({ label: page.label, dataUrl: `data:image/jpeg;base64,${jpeg.toString("base64")}` });
      } catch {
        // Optional images must not discard usable text from the slide.
      }
      signal.throwIfAborted();
      if (images.length >= 3) return images;
    }
  }
  return images;
}
