import Database from "better-sqlite3";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import schema from "@tau/db-schema/schema/main.sql?raw";
import { resolveLibraryResourcePath } from "@tau/shared/resource-path";
import PdfTable from "../pdf";
import { createReadingNotebook } from "../reading-notebook";
import PdfNotes from "../pdf-note";
import Notes from "../vl-note";
import Resources from "../vibe-learning-resource";
import Content from "../content";
import type { CreatePdfAnnotation } from "@/types";

vi.mock("electron", async () => ({
  ...(await import("../../../../../__mocks__/electron")),
  shell: { trashItem: vi.fn() },
}));
vi.mock("../../pdf-index-db", () => ({ default: { deleteDatabase: vi.fn() } }));
// 替代隐藏浏览器的传输，夹具仍走正式契约绑定与真实 SQLite 事务。
vi.mock("../../../services/content-execution", async () => {
  const { ContentPluginRegistry } = await import("@tau/plugins/content");
  const catalog = await new ContentPluginRegistry().prepareElementContracts([
    {
      id: "fixture.paper",
      elements: [
        { type: "paragraph", kind: "block", dataVersion: 1 },
        { type: "image", kind: "block", dataVersion: 1, isVoid: true },
      ],
    },
  ]);
  return {
    contentExecutor: {
      execute: ({ input }: { input: { nodes: import("slate").Descendant[] } }) =>
        catalog.createDocument(input.nodes),
    },
  };
});
describe("文献阅读与 Notebook 的存储边界", () => {
  let db: Database.Database;
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "tau-reading-"));
    db = new Database(join(dir, "workspace.db"));
    db.exec(schema);
  });
  afterEach(() => {
    db.close();
    vi.restoreAllMocks();
    rmSync(dir, { recursive: true, force: true });
  });
  function paper(name: string) {
    const filePath = join(dir, name);
    writeFileSync(filePath, `%PDF-1.4 ${name}`);
    return PdfTable.createPdf(db, {
      fileName: name,
      filePath,
      isLocal: true,
      remoteUrl: "",
      category: "",
      tags: [],
    });
  }
  function note(pdfId: number, text: string) {
    return PdfTable.addPdfAnnotation(db, {
      pdfId,
      annotation: { id: "area", pageIndex: 2 } as CreatePdfAnnotation["annotation"],
      type: "area",
      areaData: {
        captureUrl: "figure.png",
        rect: { x: 1, y: 1, width: 10, height: 10 },
        pageIndex: 2,
      },
      notes: [
        { id: "thought", note: [{ type: "paragraph", children: [{ type: "formatted", text }] }] },
      ],
    });
  }
  it("独立笔记随 Notebook 复制正文，源笔记释放不影响导出的正文", async () => {
    const pdf = paper("source.pdf");
    const id = PdfNotes.create(db, pdf.id, "旧标题", { content: [] });
    const body = note(pdf.id, "独立的思考").notes[0].note;
    const { contentExecutor } = await import("../../../services/content-execution");
    const document = await contentExecutor.execute<
      Pick<import("@/types").IContent, "content" | "contracts">
    >({ operation: "prepare-content", input: { nodes: body } });
    PdfNotes.update(db, id, { title: "阅读札记", document });
    const contentId = PdfNotes.get(db, id)!.contentId;
    const { projectId } = await createReadingNotebook(db, pdf.id);
    const other = paper("other.pdf");
    const keepId = PdfNotes.create(db, other.id, "Keep", { content: [] });
    PdfTable.removePdf(db, pdf.id);
    expect(PdfNotes.get(db, id)).toBeNull();
    expect(PdfNotes.get(db, keepId)).toMatchObject({ pdfId: other.id });
    expect(Content.getContentById(db, contentId)?.refCount).toBe(0);
    expect(
      db
        .prepare("SELECT content_id FROM content_pending_releases WHERE content_id = ?")
        .get(contentId)
    ).toEqual({ content_id: contentId });
    const copy = Notes.listByProjectId(db, projectId).find(n => n.title === "阅读札记")!;
    expect(JSON.stringify(Content.getContentById(db, copy.contentId)?.content)).toContain(
      "独立的思考"
    );
  });
  it("只复制主篇的原件和产物，源笔记删除后产物仍包含图和批注", async () => {
    const first = paper("original.pdf");
    const second = paper("other.pdf");
    const saved = note(first.id, "第一篇的见解");
    note(second.id, "不属于主篇");
    const { projectId } = await createReadingNotebook(db, first.id);
    rmSync(first.filePath);
    PdfTable.removePdfAnnotation(db, saved.id);
    const [source] = Resources.getResourcesByProjectId(db, projectId);
    const originalPath = resolveLibraryResourcePath(source.originalPath, {
      directory: dir,
      home: tmpdir(),
      locationId: "test",
    });
    expect(readFileSync(originalPath, "utf8")).toBe("%PDF-1.4 original.pdf");
    const notes = Notes.listByProjectId(db, projectId);
    expect(notes.map(n => n.title)).toEqual([expect.stringContaining("第一篇的见解")]);
    const content = Content.getContentById(db, notes[0].contentId)?.content;
    expect(content).toContainEqual(expect.objectContaining({ type: "image", url: "figure.png" }));
    expect(JSON.stringify(content)).toContain("第一篇的见解");
  });
  it("产物写入失败不留下半份 Notebook 或原件副本，可重新保存", async () => {
    const pdf = paper("paper.pdf");
    note(pdf.id, "思考");
    db.exec(
      "CREATE TRIGGER reject_note BEFORE INSERT ON vl_note BEGIN SELECT RAISE(ABORT,'reject'); END;"
    );
    await expect(createReadingNotebook(db, pdf.id)).rejects.toThrow("reject");
    expect(db.prepare("SELECT id FROM vibe_learning_project").all()).toEqual([]);
    expect(db.prepare("SELECT id FROM vibe_learning_resources").all()).toEqual([]);
    expect(
      readdirSync(join(dir, "vibe-learning"), { recursive: true }).filter(p =>
        String(p).endsWith(".pdf")
      )
    ).toEqual([]);
    db.exec("DROP TRIGGER reject_note");
    const { projectId } = await createReadingNotebook(db, pdf.id);
    expect(Notes.listByProjectId(db, projectId)[0].title).toContain("思考");
  });
});
