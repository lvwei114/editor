import type Database from "better-sqlite3";
import { basename, dirname, join } from "node:path";
import { homedir } from "node:os";
import { randomUUID } from "node:crypto";
import { constants, mkdirSync, renameSync } from "node:fs";
import { copyFile, mkdir, rm } from "node:fs/promises";
import { richTextPlainText } from "@tau/shared/rich-text-text";
import { contentExecutor } from "../../services/content-execution";
import type { IContent, PdfAnnotation } from "@/types";
import type { Descendant } from "slate";
import PdfTable from "./pdf";
import { asynchronousDatabaseCommand } from "../database-command";
import { libraryExecution } from "../../services/library-storage/host";
import { resourceContextForLocation } from "../../services/library-storage/resource-context";
import { resolveLibraryResourcePath, toLibraryResourceReference } from "@tau/shared/resource-path";
import Project from "./vibe-learning-project";
import Resources from "./vibe-learning-resource";
import Content from "./content";
import PdfNotes from "./pdf-note";
import Notes from "./vl-note";

export default class ReadingNotebookTable {
  static getListenEvents() {
    return { "pdf:reading-notebook": asynchronousDatabaseCommand(createReadingNotebook) };
  }
}
export async function createReadingNotebook(db: Database.Database, id: number) {
  const source = PdfTable.getPdfById(db, id);
  const location = libraryExecution.optionalPaths()?.location;
  const context = location
    ? resourceContextForLocation(location)
    : {
        directory: dirname(db.name),
        home: homedir(),
        locationId: "local",
      };
  const root = source.isLocal
    ? join(context.directory, "vibe-learning", basename(db.name, ".db"))
    : null;
  const staging = root ? join(root, `incoming-${randomUUID()}.pdf`) : null;
  let copied: string | null = null;
  try {
    if (root && staging) {
      await mkdir(root, { recursive: true });
      await copyFile(
        resolveLibraryResourcePath(source.filePath, context),
        staging,
        constants.COPYFILE_FICLONE | constants.COPYFILE_EXCL
      );
    }
    const records = PdfTable.getPdfAnnotations(db, id);
    const products: { title: string; document: Pick<IContent, "content" | "contracts"> }[] = [];
    for (const record of records) {
      const product = await prepareProduct(record);
      if (product) products.push(product);
    }
    return db.transaction(() => {
      const pdf = PdfTable.getPdfById(db, id);
      if (
        pdf.createTime !== source.createTime ||
        pdf.filePath !== source.filePath ||
        pdf.isLocal !== source.isLocal ||
        pdf.remoteUrl !== source.remoteUrl
      )
        throw new Error("PDF 已更换，请重试");
      const current = PdfTable.getPdfAnnotations(db, id);
      if (
        current.length !== records.length ||
        current.some((r, i) => r.id !== records[i].id || r.updateTime !== records[i].updateTime)
      )
        throw new Error("笔记或图表已变更，请重新保存");
      const title = pdf.title?.trim() || pdf.fileName.replace(/\.pdf$/i, "") || pdf.fileName;
      const projectId = Project.create(db, { title }).id;
      let originalPath = pdf.remoteUrl;
      if (root && staging) {
        const dir = join(root, String(projectId));
        mkdirSync(dir, { recursive: true });
        copied = join(dir, `${randomUUID()}.pdf`);
        renameSync(staging, copied);
        originalPath = toLibraryResourceReference(copied, context.directory);
      }
      if (!originalPath) throw new Error("找不到论文原件");
      const resource = Resources.createResource(db, {
        projectId,
        name: pdf.fileName,
        originalPath,
        resourceType: "pdf",
        sourceType: pdf.isLocal ? "local" : "remote",
      });
      for (const note of PdfNotes.list(db, id)) {
        const document = Content.getContentById(db, note.contentId);
        if (!document) throw new Error("笔记正文不存在");
        products.push({ title: note.title, document });
      }
      for (const { title, document } of products) {
        Content.createOwnedContent(db, document, contentId =>
          Notes.create(db, { projectId, contentId, type: "note", title })
        );
      }
      return {
        projectId,
        resourceId: resource.id,
        resourceName: resource.name,
        originalPath: copied ?? originalPath,
      };
    })();
  } catch (error) {
    if (copied) await rm(copied, { force: true });
    throw error;
  } finally {
    if (staging) await rm(staging, { force: true });
  }
}

async function prepareProduct(record: PdfAnnotation) {
  const page = (record.areaData?.pageIndex ?? record.annotation.pageIndex ?? 0) + 1;
  const quote = record.annotation.custom?.text ?? record.annotation.contents;
  const body: Descendant[] = [];
  if (typeof quote === "string" && quote.trim())
    body.push({ type: "paragraph", children: [{ type: "formatted", text: quote }] });
  if (record.areaData?.captureUrl)
    body.push({
      type: "image",
      url: record.areaData.captureUrl,
      children: [{ type: "formatted", text: "" }],
    });
  for (const n of record.notes) body.push(...n.note);
  if (!body.length) return null;
  const label =
    richTextPlainText(record.notes.flatMap(n => n.note)).trim() ||
    (typeof quote === "string" ? quote.trim() : "");

  const document = await contentExecutor.execute<Pick<IContent, "content" | "contracts">>({
    operation: "prepare-content",
    input: { nodes: body },
  });
  return { title: `p. ${page}${label ? " · " + label.slice(0, 60) : ""}`, document };
}
