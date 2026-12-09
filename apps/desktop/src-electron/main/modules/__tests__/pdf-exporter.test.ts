import { EventEmitter } from "node:events";
import { mkdtemp, readFile, rm, rmdir, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, extname, join } from "node:path";
import { runInNewContext } from "node:vm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PdfExportPayload } from "@/types/pdf-export";
import { exportPdfWithDialog } from "../pdf-exporter";

const mocks = vi.hoisted(() => ({
  showSaveDialog: vi.fn(),
  loadFile: vi.fn<(path: string) => Promise<void>>(),
  destroy: vi.fn(),
  executeJavaScript: vi.fn<(code: string) => Promise<unknown>>(),
  printToPDF: vi.fn(),
}));
const contents = Object.assign(new EventEmitter(), {
  mainFrame: { executeJavaScript: mocks.executeJavaScript },
  printToPDF: mocks.printToPDF,
  setWindowOpenHandler: vi.fn(),
});
vi.mock("electron", () => ({
  dialog: { showSaveDialog: mocks.showSaveDialog },
  BrowserWindow: vi.fn().mockImplementation(() => ({
    loadFile: mocks.loadFile,
    isDestroyed: () => false,
    destroy: mocks.destroy,
    webContents: contents,
  })),
}));

const payload: PdfExportPayload = {
  html: "<h1>Test</h1>",
  styles: "body { margin: 0; }",
  metadata: { title: "Test Document" },
  options: {
    pageSize: "A4",
    landscape: false,
    margins: { top: 20, bottom: 20, left: 15, right: 15 },
    printBackground: true,
    displayHeaderFooter: false,
    chapterBreak: true,
    codeBlockBreak: { strategy: "adaptive" },
  },
};

const pdfBytes = Buffer.from("pdf-data");
let output: string;
let loadedPath: string;
let loadedHtml: string;

describe("pdf-exporter", () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    contents.removeAllListeners();
    output = join(await mkdtemp(join(tmpdir(), "tau-pdf-test-")), "export.pdf");
    loadedPath = "";
    loadedHtml = "";
    mocks.showSaveDialog.mockResolvedValue({ canceled: false, filePath: output });
    mocks.loadFile.mockImplementation(async path => {
      loadedPath = path;
      loadedHtml = await readFile(path, "utf8");
    });
    mocks.executeJavaScript.mockResolvedValue({ failed: 0, timedOut: 0, pageTimedOut: false });
    mocks.printToPDF.mockResolvedValue(pdfBytes);
  });

  afterEach(async () => {
    await rm(output, { force: true });
    await rmdir(dirname(output));
  });

  it("用户取消导出时不加载临时 HTML", async () => {
    mocks.showSaveDialog.mockResolvedValue({ canceled: true });

    expect(await exportPdfWithDialog(payload)).toEqual({
      canceled: true,
      filePath: null,
      warnings: [],
    });
    expect(mocks.loadFile).not.toHaveBeenCalled();
  });

  it("从临时文件加载含大体积截帧的 HTML，按英寸打印，保存后清理文件", async () => {
    const image = `data:image/png;base64,${"AAAA".repeat(550_000)}`;
    const result = await exportPdfWithDialog({ ...payload, html: `<img src="${image}">` });

    expect(result).toEqual({ canceled: false, filePath: output, warnings: [] });
    expect(extname(loadedPath)).toBe(".html");
    expect(loadedHtml).toContain(image);
    const printOptions = mocks.printToPDF.mock.calls[0][0];
    expect(printOptions.margins.top).toBeCloseTo(20 / 25.4, 5);
    expect(printOptions.margins.bottom).toBeCloseTo(20 / 25.4, 5);
    expect(printOptions.margins.left).toBeCloseTo(15 / 25.4, 5);
    expect(printOptions.margins.right).toBeCloseTo(15 / 25.4, 5);
    expect(await readFile(output)).toEqual(pdfBytes);
    await expect(stat(loadedPath)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("从 DOM 就绪开始等待解码，即使页面加载卡在坏图也不提前打印", async () => {
    mocks.loadFile.mockImplementation(() => {
      contents.emit("dom-ready");
      return Promise.withResolvers<void>().promise;
    });
    const { promise: decoded, resolve: finishDecode } = Promise.withResolvers<void>();
    const decode = vi.fn(() => decoded);
    const broken = { decode: () => Promise.reject(new Error("bad image")), remove: vi.fn() };
    mocks.executeJavaScript.mockImplementationOnce(code =>
      runInNewContext(code, {
        document: { images: [{ decode }, broken] },
        window: {},
        setTimeout,
        clearTimeout,
      })
    );

    const exporting = exportPdfWithDialog(payload);
    await vi.waitFor(() => expect(decode).toHaveBeenCalled());
    expect(mocks.printToPDF).not.toHaveBeenCalled();
    finishDecode();
    const result = await exporting;
    expect(result.filePath).toBe(output);
    expect(result.warnings).toHaveLength(1);
    expect(broken.remove).toHaveBeenCalledTimes(1);
  });

  it("打印失败时报告错误并清理临时 HTML", async () => {
    mocks.printToPDF.mockRejectedValue(new Error("print failed"));

    const result = await exportPdfWithDialog(payload);

    expect(result.canceled).toBe(false);
    expect(result.filePath).toBeNull();
    expect(result.warnings[0]).toContain("print failed");
    await expect(stat(loadedPath)).rejects.toMatchObject({ code: "ENOENT" });
  });
});
