import { escapeHtml } from "@tau/shared/escape-html";
import { inlineLocalImage, isRemoteUrl, type AssetIo } from "@/utils/content-transfer/assets";

export interface PdfCoverMetadata {
  title: string;
  author?: string;
  description?: string;
  coverImageSrc?: string;
  exportDate?: Date;
}

export const buildPdfCover = async (metadata: PdfCoverMetadata, io?: AssetIo): Promise<string> => {
  let image = "";
  const source = metadata.coverImageSrc?.trim();
  if (source) {
    try {
      const src = isRemoteUrl(source) ? source : await inlineLocalImage(source, io);
      image = `<img src="${escapeHtml(src)}" alt="${escapeHtml(metadata.title)}" />`;
    } catch (error) {
      console.warn("PDF 封面图片读取失败，已使用排版封面:", error);
    }
  }

  const title = escapeHtml(metadata.title);
  const author = metadata.author?.trim();
  const description = metadata.description?.trim();
  const date = metadata.exportDate?.toLocaleDateString();
  return `<header class="pdf-cover">
  ${image}
  <h1>${title}</h1>
  ${author ? `<p>${escapeHtml(author)}</p>` : ""}
  <hr />
  ${description ? `<p class="pdf-cover-description">${escapeHtml(description)}</p>` : ""}
  ${date ? `<p>${escapeHtml(date)}</p>` : ""}
</header>`;
};
