import { scanMarkdownHeadings } from "../../utils/markdown-outline";
import { smartChunkWithRanges, VL_INDEX_CHUNK_OPTIONS } from "../../utils/smart-chunk";

export function chunkPresentation(content: string) {
  const slides = scanMarkdownHeadings(content).filter(
    heading => heading.level === 2 && /^Slide [1-9]\d*(?: — |$)/.test(heading.title)
  );
  if (!slides.length) return smartChunkWithRanges(content, VL_INDEX_CHUNK_OPTIONS);
  return slides.flatMap((slide, index) =>
    smartChunkWithRanges(
      content.slice(slide.offset, slides[index + 1]?.offset),
      VL_INDEX_CHUNK_OPTIONS
    ).map(chunk => ({
      ...chunk,
      headingPath: chunk.headingPath?.endsWith(" > Speaker Notes")
        ? `${slide.headingPath} > Speaker Notes`
        : slide.headingPath,
      startOffset: chunk.startOffset + slide.offset,
      endOffset: chunk.endOffset + slide.offset,
      startLine: chunk.startLine + slide.line - 1,
      endLine: chunk.endLine + slide.line - 1,
    }))
  );
}
