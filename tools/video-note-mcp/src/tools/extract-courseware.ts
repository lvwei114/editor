import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { coursewareImagesFor, extractCourseware, ScannedCoursewareError } from "../core/courseware.js";

const scannedMessage = "PDF 没有文本层，已跳过；如需识别扫描内容，请先在外部完成 OCR。";
const pageSchema = z.object({ label: z.string(), text: z.string() });

export function registerExtractCourseware(server: McpServer) {
  server.registerTool("extract_courseware", {
    description: "读取本地 PDF 或 PPTX 的文字页；PPTX 可选附带内嵌图片。扫描版 PDF 明确返回 scanned。",
    inputSchema: z.strictObject({ path: z.string().min(1), includeImages: z.boolean().default(false) }),
    outputSchema: z.object({
      pages: z.array(pageSchema),
      scanned: z.boolean().optional(),
      notice: z.string().optional(),
      images: z.array(z.object({ label: z.string(), dataUrl: z.string() })).optional(),
    }),
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, async ({ path, includeImages }, { signal }) => {
    try {
      const extracted = await extractCourseware(path, signal);
      const pages = extracted.map(({ label, text }) => ({ label, text }));
      const images = includeImages ? await coursewareImagesFor(extracted, signal) : [];
      const result = { pages, ...(images.length ? { images } : {}) };
      return { structuredContent: result, content: [{ type: "text", text: JSON.stringify(result) }] };
    } catch (error) {
      signal.throwIfAborted();
      if (!(error instanceof ScannedCoursewareError)) {
        throw new Error("无法读取课件，请检查文件路径、权限及 PDF 或 PPTX 格式。");
      }
      const result = { pages: [], scanned: true, notice: scannedMessage };
      return { structuredContent: result, content: [{ type: "text", text: scannedMessage }] };
    }
  });
}
