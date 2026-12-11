import { extname } from "node:path";
import { parseOoxmlPresentation, slideToMarkdown } from "./ooxml-presentation.js";

export interface CoursewarePage {
  label: string;
  text: string;
}

export interface CoursewareReference {
  pages: CoursewarePage[];
}

export function extractCourseware(filePath: string): CoursewareReference {
  const extension = extname(filePath).toLowerCase();
  if (extension === ".pdf") throw new Error("PDF 课件提取尚未实现，请提供 PPTX 课件。");
  if (extension !== ".pptx") throw new Error(`不支持的课件格式：${extension || "无扩展名"}`);
  const deck = parseOoxmlPresentation(filePath);
  return {
    pages: deck.slides.map(slide => ({
      label: `Slide ${slide.number}`,
      text: slideToMarkdown(slide),
    })),
  };
}
