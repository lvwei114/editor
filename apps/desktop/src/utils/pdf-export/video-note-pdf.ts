import type { Descendant } from "slate";
import { exportPdfWithDialog } from "@/commands";
import type { PdfExportPayload, PdfExportResult } from "@/types";
import { sanitizeFileName } from "@/utils/file-name";
import { buildPdfHtml, processCodeBlocks } from "@/utils/pdf-html-builder";
import type { PdfCoverMetadata } from "./cover";

export interface ExportVideoNoteToPdfInput {
  content: Descendant[];
  metadata: PdfCoverMetadata;
  defaultFileName?: string;
}

export const exportVideoNoteToPdfWithDialog = async (
  input: ExportVideoNoteToPdfInput
): Promise<PdfExportResult> => {
  // 1. 构建 HTML 和样式
  const { html: bodyHtml, styles } = await buildPdfHtml({
    content: input.content || [],
    title: input.metadata.title,
    author: input.metadata.author,
    chapterBreak: true,
    cover: input.metadata.coverImageSrc?.trim() ? input.metadata : undefined,
  });

  // 2. 处理代码块分页
  const processedHtml = processCodeBlocks(bodyHtml, "adaptive");

  // 3. 构建 PDF 导出 payload
  const payload: PdfExportPayload = {
    html: processedHtml,
    styles,
    metadata: {
      title: input.metadata.title,
      author: input.metadata.author,
      subject: input.metadata.description,
    },
    options: {
      pageSize: "A4",
      landscape: false,
      margins: {
        top: 20,
        bottom: 20,
        left: 20,
        right: 20,
      },
      printBackground: true,
      displayHeaderFooter: false,
      chapterBreak: true,
      codeBlockBreak: {
        strategy: "adaptive",
      },
    },
    defaultFileName: sanitizeFileName(input.defaultFileName || input.metadata.title, "未命名文档"),
  };

  // 4. 调用导出对话框
  return await exportPdfWithDialog(payload);
};
