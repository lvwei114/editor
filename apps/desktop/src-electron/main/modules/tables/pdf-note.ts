import type Database from "better-sqlite3";
import type { PdfNote, ICreateContent } from "@/types";
import Content from "./content";
import Operation from "./operation";
const select =
  "SELECT id,pdf_id AS pdfId,content_id AS contentId,title,create_time AS createTime,update_time AS updateTime FROM pdf_notes";
type Body = Pick<ICreateContent, "content" | "contracts">;
export default class PdfNotes {
  static getListenEvents() {
    return {
      "pdf-note:list": this.list,
      "pdf-note:get": this.get,
      "pdf-note:create": this.create,
      "pdf-note:update": this.update,
      "pdf-note:delete": this.remove,
    };
  }
  static list(db: Database.Database, pdfId: number) {
    return db.prepare(`${select} WHERE pdf_id=? ORDER BY create_time,id`).all(pdfId) as PdfNote[];
  }
  static get(db: Database.Database, id: number) {
    const row = db.prepare(`${select} WHERE id=?`).get(id) as PdfNote | undefined;
    return row ? { ...row, document: Content.getContentById(db, row.contentId) } : null;
  }
  static create(db: Database.Database, pdfId: number, title: string, body: Body) {
    return Content.createOwnedContent(db, body, contentId => {
      if (!db.prepare("SELECT 1 FROM pdfs WHERE id=?").get(pdfId)) throw new Error("PDF 不存在");
      const now = Date.now();
      const id = db
        .prepare(
          "INSERT INTO pdf_notes(create_time,update_time,pdf_id,content_id,title) VALUES(?,?,?,?,?)"
        )
        .run(now, now, pdfId, contentId, title).lastInsertRowid;
      Operation.insertOperation(db, "pdf-note", "insert", id, now);
      return Number(id);
    });
  }
  static update(db: Database.Database, id: number, input: { title?: string; document?: Body }) {
    return db
      .transaction(() => {
        const row = PdfNotes.get(db, id);
        if (!row) throw new Error("笔记不存在");
        if (input.document) Content.updateContent(db, row.contentId, input.document);
        const now = Date.now();
        db.prepare("UPDATE pdf_notes SET title=?,update_time=? WHERE id=?").run(
          input.title ?? row.title,
          now,
          id
        );
        Operation.insertOperation(db, "pdf-note", "update", id, now);
      })
      .immediate();
  }
  static remove(db: Database.Database, id: number) {
    return db.transaction(() => {
      const row = db.prepare("DELETE FROM pdf_notes WHERE id=? RETURNING content_id").get(id) as
        | { content_id: number }
        | undefined;
      if (!row) return 0;
      Content.deleteContent(db, row.content_id);
      Operation.insertOperation(db, "pdf-note", "delete", id, Date.now());
      return 1;
    })();
  }
}
