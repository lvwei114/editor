import { escapeHtml } from "@tau/shared/escape-html";
import { BrowserWindow, dialog } from "electron";
import { mkdtemp, rm, rmdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PdfExportPayload, PdfExportResult } from "@/types/pdf-export";

/**
 * PDF 打印专用样式
 * 控制分页、避免元素截断、优化排版
 */
const PDF_PRINT_CSS = `
@media print {
  /* 标题避免孤行 */
  h1, h2, h3, h4, h5, h6 {
    page-break-after: avoid;
    page-break-inside: avoid;
    break-after: avoid;
    break-inside: avoid;
  }

  /* 已由封面、目录或外层章节分页的起始标题不再换页。 */
  .chapter-break h1:not(.pdf-cover h1, body > h1:first-child, .pdf-cover + h1, .pdf-toc + h1, body > section > h1:first-child) {
    page-break-before: always;
    break-before: always;
  }

  /* 段落孤行/寡行控制 */
  p {
    orphans: 3;
    widows: 3;
  }

  /* 代码块避免截断 */
  pre, .code-block {
    page-break-inside: avoid;
    break-inside: avoid;
    overflow: visible;
    white-space: pre-wrap;
  }

  /* 明确禁止分页的代码块 - 使用更强的约束 */
  pre.no-break, .code-block.no-break {
    page-break-inside: avoid !important;
    break-inside: avoid !important;
    display: inline-block;
    width: 100%;
    vertical-align: top;
  }

  /* 长代码块允许跨页 */
  pre.allow-break {
    page-break-inside: auto;
    break-inside: auto;
  }

  /* 表格避免截断 */
  table {
    page-break-inside: avoid;
    break-inside: avoid;
  }

  /* 表头跨页重复 */
  thead {
    display: table-header-group;
  }

  /* 表格行避免截断 */
  tr {
    page-break-inside: avoid;
    break-inside: avoid;
  }

  /* 图片避免截断 */
  img, svg, figure {
    page-break-inside: avoid;
    break-inside: avoid;
    max-width: 100%;
    height: auto;
  }

  /* Callout 避免截断 */
  .callout {
    page-break-inside: avoid;
    break-inside: avoid;
  }

  /* 数学公式避免截断 */
  .block-math, .math-display {
    page-break-inside: avoid;
    break-inside: avoid;
  }

  /* 图表避免截断 */
  .diagram-svg, .mermaid {
    page-break-inside: avoid;
    break-inside: avoid;
  }

  /* 隐藏不需要打印的元素 */
  .no-print {
    display: none !important;
  }
}
`.trim();

/**
 * 构建完整的 PDF HTML 文档
 */
const buildPdfHtml = (payload: PdfExportPayload): string => {
  const { html, styles, metadata, options } = payload;

  // 添加章节换页类
  const bodyClass = options.chapterBreak ? "chapter-break" : "";
  const paper = getPaperSizeInInch(options.pageSize, options.landscape);
  const margins = resolvePdfMargins(options.margins);
  const printableHeight = Math.max(0, paper.height - margins.top - margins.bottom);

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: https: http:; font-src data: https: http:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
  <title>${escapeHtml(metadata.title)}</title>
  ${metadata.author ? `<meta name="author" content="${escapeHtml(metadata.author)}">` : ""}
  ${metadata.subject ? `<meta name="subject" content="${escapeHtml(metadata.subject)}">` : ""}
  ${metadata.keywords ? `<meta name="keywords" content="${escapeHtml(metadata.keywords)}">` : ""}

  <!-- 基础样式 -->
  <style>:root { --pdf-printable-height: ${printableHeight}in; }
${styles}</style>

  <!-- PDF 打印样式 -->
  <style>${PDF_PRINT_CSS}</style>
</head>
<body class="${bodyClass}">
  ${html}
</body>
</html>`;
};

/**
 * 确保文件名有 .pdf 扩展名
 */
const ensurePdfExtension = (fileName: string): string => {
  if (/\.pdf$/i.test(fileName)) {
    return fileName;
  }
  return `${fileName}.pdf`;
};

const mmToInch = (mm: number) => mm / 25.4;

const resolvePdfMargins = (margins?: {
  top?: number;
  bottom?: number;
  left?: number;
  right?: number;
}) => {
  return {
    top: mmToInch(margins?.top ?? 20),
    bottom: mmToInch(margins?.bottom ?? 20),
    left: mmToInch(margins?.left ?? 15),
    right: mmToInch(margins?.right ?? 15),
  };
};

const getPaperSizeInInch = (
  pageSize: PdfExportPayload["options"]["pageSize"] = "A4",
  landscape = false
) => {
  const paperSizeMap: Record<
    PdfExportPayload["options"]["pageSize"],
    { width: number; height: number }
  > = {
    A3: { width: 11.69, height: 16.54 },
    A4: { width: 8.27, height: 11.69 },
    A5: { width: 5.83, height: 8.27 },
    Letter: { width: 8.5, height: 11 },
    Legal: { width: 8.5, height: 14 },
    Tabloid: { width: 11, height: 17 },
  };
  const base = paperSizeMap[pageSize] || paperSizeMap.A4;
  if (!landscape) {
    return base;
  }
  return {
    width: base.height,
    height: base.width,
  };
};

const applyAdaptiveCodeBlockBreaks = async (win: BrowserWindow, payload: PdfExportPayload) => {
  const marginsInInch = resolvePdfMargins(payload.options.margins);
  const paper = getPaperSizeInInch(
    payload.options.pageSize || "A4",
    payload.options.landscape || false
  );
  const printableHeightPx = Math.max(
    1,
    (paper.height - marginsInInch.top - marginsInInch.bottom) * 96
  );

  await win.webContents.mainFrame.executeJavaScript(`
    (() => {
      const printableHeightPx = ${JSON.stringify(printableHeightPx)};

      const countLines = (block) => {
        const lineNodes = block.querySelectorAll(".line");
        if (lineNodes.length > 0) {
          return lineNodes.length;
        }
        const text = (block.textContent || "").replace(/\\n$/, "");
        if (!text) return 1;
        return text.split(/\\r?\\n/).length;
      };

      const isElementVisible = (el) => {
        const rect = el.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      };

      const applyPass = () => {
        const blocks = Array.from(document.querySelectorAll("pre, .code-block"))
          .filter((el) => el instanceof HTMLElement && isElementVisible(el));

        for (const block of blocks) {
          block.classList.remove("allow-break", "no-break");

          const rect = block.getBoundingClientRect();
          const blockTop = rect.top + window.scrollY;
          const blockHeight = rect.height;
          const offsetInPage = blockTop % printableHeightPx;
          const remainingInPage = printableHeightPx - offsetInPage;

          const lineHeightValue = parseFloat(window.getComputedStyle(block).lineHeight);
          const lineHeight = Number.isFinite(lineHeightValue) && lineHeightValue > 0
            ? lineHeightValue
            : 22;
          const totalLines = countLines(block);
          const linesFitCurrentPage = Math.floor(remainingInPage / lineHeight);

          if (blockHeight <= remainingInPage) {
            block.classList.add("no-break");
            continue;
          }

          if (blockHeight > printableHeightPx) {
            block.classList.add("allow-break");
            continue;
          }

          const longEnoughToSplit = totalLines >= 12;
          const hasEnoughRoomToAvoidUglySplit = linesFitCurrentPage >= 4;
          if (longEnoughToSplit && hasEnoughRoomToAvoidUglySplit) {
            block.classList.add("allow-break");
          } else {
            block.classList.add("no-break");
          }
        }
      };

      // 连续两次计算，减少样式变更后的布局抖动
      applyPass();
      applyPass();
    })();
  `);
};

const loadPdfDocument = async (win: BrowserWindow, path: string) => {
  // loadFile 等待远程资源；DOM 就绪后由我们自己限制图片等待时间。
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  win.webContents.once("dom-ready", resolve);
  const timeout = setTimeout(() => reject(new Error("PDF document load timed out")), 10_000);
  const loadPromise = win.loadFile(path);
  try {
    await Promise.race([promise, loadPromise]);
  } finally {
    clearTimeout(timeout);
    win.webContents.removeListener("dom-ready", resolve);
    void loadPromise.catch(() => undefined);
  }
};

const waitForPageReady = async (win: BrowserWindow) => {
  // WebContents.executeJavaScript 等待整页 load，直接在已就绪的主 frame 中运行。
  const readiness = await win.webContents.mainFrame.executeJavaScript(`
      (async () => {
        let failed = 0;
        let timedOut = 0;
        const pending = new Set(document.images);
        const waitImage = async image => {
          let timer;
          try {
            if (image.loading === "lazy") image.loading = "eager";
            const outcome = await Promise.race([
              image.decode().then(() => "decoded", () => "failed"),
              new Promise(resolve => { timer = setTimeout(() => resolve("timeout"), 5000); }),
            ]);
            if (!pending.delete(image)) return;
            if (outcome === "decoded") return;
            if (outcome === "timeout") timedOut++;
            else failed++;
            image.remove();
          } finally {
            clearTimeout(timer);
          }
        };
        const waitLayout = async () => {
          await document.fonts?.ready;
          await window.MathJax?.typesetPromise?.();
        };
        let timer;
        const pageTimedOut = await Promise.race([
          Promise.all([
            ...Array.from(pending, waitImage),
            waitLayout().catch(() => undefined),
          ]).then(() => false),
          new Promise(resolve => { timer = setTimeout(() => resolve(true), 8000); }),
        ]);
        clearTimeout(timer);
        timedOut += pending.size;
        for (const image of pending) image.remove();
        pending.clear();
        return { failed, timedOut, pageTimedOut };
      })()
    `);
  if (
    !readiness ||
    typeof readiness !== "object" ||
    !("failed" in readiness) ||
    typeof readiness.failed !== "number" ||
    !("timedOut" in readiness) ||
    typeof readiness.timedOut !== "number" ||
    !("pageTimedOut" in readiness) ||
    typeof readiness.pageTimedOut !== "boolean"
  )
    throw new Error("PDF renderer returned invalid readiness diagnostics");
  return {
    failed: readiness.failed,
    timedOut: readiness.timedOut,
    pageTimedOut: readiness.pageTimedOut,
  };
};

/** 导出 PDF（带保存对话框） */
export const exportPdfWithDialog = async (payload: PdfExportPayload): Promise<PdfExportResult> => {
  const warnings: string[] = [];
  let win: BrowserWindow | undefined;
  let tempDir: string | undefined;
  let tempHtmlPath: string | undefined;
  try {
    const result = await dialog.showSaveDialog({
      title: "导出 PDF",
      defaultPath: ensurePdfExtension(
        payload.defaultFileName || payload.metadata.title || "未命名文档"
      ),
      filters: [{ name: "PDF 文件", extensions: ["pdf"] }],
    });
    if (result.canceled || !result.filePath) return { canceled: true, filePath: null, warnings };

    console.info("[pdf-export] Starting PDF export");
    tempDir = await mkdtemp(join(tmpdir(), "tau-pdf-"));
    tempHtmlPath = join(tempDir, "document.html");
    await writeFile(tempHtmlPath, buildPdfHtml(payload), { flag: "wx", mode: 0o600 });

    win = new BrowserWindow({
      show: false,
      width: 794, // A4 宽度（像素，96 DPI）
      height: 1123, // A4 高度（像素，96 DPI）
      webPreferences: {
        offscreen: true,
        nodeIntegration: false,
        contextIsolation: true,
      },
    });
    win.webContents.on("will-navigate", event => event.preventDefault());
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    await loadPdfDocument(win, tempHtmlPath);

    const { failed, timedOut, pageTimedOut } = await waitForPageReady(win);
    if (failed || timedOut) {
      console.warn("[pdf-export] Skipped images that could not be decoded", { failed, timedOut });
      warnings.push(`部分 PDF 图片未能加载（失败 ${failed} 张，超时 ${timedOut} 张）`);
    }
    if (pageTimedOut) console.warn("[pdf-export] Page readiness timed out");

    if (payload.options.codeBlockBreak?.strategy === "adaptive") {
      await applyAdaptiveCodeBlockBreaks(win, payload);
    }

    // 6. 生成 PDF
    const generateOutline = payload.options.generateOutline ?? false;
    const pdfData = await win.webContents.printToPDF({
      pageSize: payload.options.pageSize || "A4",
      landscape: payload.options.landscape || false,
      printBackground: payload.options.printBackground ?? true,
      margins: resolvePdfMargins(payload.options.margins),
      preferCSSPageSize: false,
      displayHeaderFooter: payload.options.displayHeaderFooter ?? false,
      headerTemplate: payload.options.headerTemplate || "<div></div>",
      footerTemplate: payload.options.footerTemplate || "<div></div>",
      // 书签大纲依赖 tagged PDF 管线生成，两者一起开启
      generateTaggedPDF: generateOutline,
      generateDocumentOutline: generateOutline,
    });

    // 7. 保存文件
    await writeFile(result.filePath, pdfData);

    return {
      canceled: false,
      filePath: result.filePath,
      warnings,
    };
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    console.error("[pdf-export] PDF export failed:", error);
    warnings.push(`PDF 生成失败: ${errorMessage}`);

    return {
      canceled: false,
      filePath: null,
      warnings,
    };
  } finally {
    try {
      if (win && !win.isDestroyed()) win.destroy();
    } catch (error) {
      console.warn("[pdf-export] Failed to close print window:", error);
    }
    try {
      if (tempHtmlPath) await rm(tempHtmlPath, { force: true });
      if (tempDir) await rmdir(tempDir);
    } catch (error) {
      console.warn("[pdf-export] Failed to remove temporary HTML:", error);
    }
  }
};
