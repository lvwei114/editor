import { extname } from "node:path";
import sharp from "sharp";
import { parseOoxmlPresentation, slideToMarkdown } from "./ooxml-presentation";
import type { CoursewareReference } from "../../../shared/organize-courseware";

export async function readPresentationCourseware(
  path: string,
  includeImages: boolean
): Promise<CoursewareReference> {
  const deck = parseOoxmlPresentation(path);
  const seen = new Set<string>();
  const pages: CoursewareReference["pages"] = [];
  let imageBudget = includeImages ? 16 : 0;
  let textBudget = 96_000;
  for (const slide of deck.slides) {
    if (textBudget <= 0 && imageBudget <= 0) break;
    const text = slideToMarkdown(slide).slice(0, Math.min(2_400, Math.max(0, textBudget)));
    textBudget -= text.length;
    const images: string[] = [];
    if (includeImages && imageBudget > 0) {
      for (const image of slide.images) {
        if (
          seen.has(image.part) ||
          !/\.(?:png|jpe?g|webp|gif|bmp|tiff?)$/i.test(extname(image.part))
        )
          continue;
        seen.add(image.part);
        try {
          const bytes = deck.readImage(image.part, 12 * 1024 * 1024);
          if (!bytes) continue;
          const thumbnail = await sharp(bytes, { limitInputPixels: 24_000_000 })
            .resize(960, 960, { fit: "inside", withoutEnlargement: true })
            .flatten({ background: "white" })
            .jpeg({ quality: 72 })
            .toBuffer();
          images.push(`data:image/jpeg;base64,${thumbnail.toString("base64")}`);
          if (--imageBudget === 0 || images.length === 2) break;
        } catch (error) {
          console.warn(`[Courseware] Embedded image unavailable: Slide ${slide.number}`, error);
        }
      }
    }
    if (text || images.length) pages.push({ label: `Slide ${slide.number}`, text, images });
  }
  return { pages };
}

export async function readPdfCourseware(path: string): Promise<CoursewareReference> {
  const { extractPdfInWorker } = await import("./pdf-extract-client");
  const { pages } = await extractPdfInWorker(path);
  const reference: CoursewareReference = { pages: [] };
  let remaining = 96_000;
  for (const { pageNumber, content } of pages) {
    if (remaining <= 0) break;
    const text = content.trim().slice(0, Math.min(2_400, remaining));
    if (!text) continue;
    remaining -= text.length;
    reference.pages.push({ label: `Page ${pageNumber}`, text });
  }
  if (!reference.pages.length) reference.skipped = "no-pdf-text";
  return reference;
}
