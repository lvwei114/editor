import { readContentForExport } from "@/services/content-transfer";
import type { Descendant } from "slate";
import { exportPdfWithDialog } from "@/commands";
import type { PdfExportPayload, PdfExportResult } from "@/types";
import { sanitizeFileName } from "@/utils/file-name";
import { buildPdfHtml, processCodeBlocks } from "@/utils/pdf-html-builder";
import type { PdfCoverMetadata } from "./cover";

export interface ExportSlateToPdfInput {
  content: Descendant[];
  contentId?: number;
  metadata: PdfCoverMetadata;
  includeCover?: boolean;
  defaultFileName?: string;
}

export const exportSlateToPdfWithDialog = async (
  input: ExportSlateToPdfInput
): Promise<PdfExportResult> => {
  const document = await readContentForExport(input.content || [], input.contentId);
  const { html: bodyHtml, styles } = await buildPdfHtml({
    content: document.content,
    title: input.metadata.title,
    author: input.metadata.author,
    chapterBreak: true,
    cover: input.includeCover || input.metadata.coverImageSrc?.trim() ? input.metadata : undefined,
  });

  const processedHtml = processCodeBlocks(bodyHtml, "adaptive");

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

  return await exportPdfWithDialog(payload);
};
