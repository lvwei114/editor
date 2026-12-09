import { ensureModule } from "@/commands/module-init";
import { invoke } from "@/electron";
import { getContentById } from "@/commands/content";
import { getPdfById } from "@/commands/pdf";
import { getProjectTree } from "@/commands/project";
import { getVLResourcesByProjectId } from "@/commands/vibe-learning";
import { bindDatabaseCommands } from "@/services/command-context";
import { captureLibraryFiles } from "@/services/library-files";
import { parsePdfResourceMeta } from "@/features/vibe-learning/views/VibeLearningView/stage/viewers/pdfResourceBridge";
import { remoteResourceToLocal } from "@/utils/resouce";
import { EProjectItemType } from "@/types/project";
import type { Descendant } from "slate";
import type { VLResource } from "@/types/vibe-learning";
import type { FileAttachmentElement } from "@/editor-extensions/file-attachment/types";
import { isOoxmlPresentation } from "../../../../shared/ooxml-presentation";
import type { CoursewareReference } from "../../../../shared/organize-courseware";

export type CoursewareSource =
  | { kind: "notebook"; projectId: number; resourceId: number }
  | { kind: "project-pdf"; projectId: number; itemId: number }
  | { kind: "project-file"; projectId: number; itemId: number; path: string };

export interface CoursewareChoice {
  key: string;
  label: string;
  source: CoursewareSource;
}

const isPdf = (name: string) => /\.pdf$/i.test(name);
const isSupported = (name: string) => isPdf(name) || isOoxmlPresentation(name);
const isRemote = (path: string) => /^https?:\/\//i.test(path);

function attachments(nodes: Descendant[]): FileAttachmentElement[] {
  return nodes.flatMap(node => {
    if (
      "type" in node &&
      node.type === "file-attachment" &&
      "filePath" in node &&
      typeof node.filePath === "string" &&
      "fileName" in node &&
      typeof node.fileName === "string" &&
      isSupported(node.fileName)
    ) {
      return [node as FileAttachmentElement];
    }
    return "children" in node ? attachments(node.children) : [];
  });
}

export function notebookCoursewareChoices(resources: VLResource[]): CoursewareChoice[] {
  return resources.flatMap(resource => {
    if (
      !(
        resource.resourceType === "pdf" ||
        resource.resourceType === "pptx" ||
        isOoxmlPresentation(resource.name)
      )
    )
      return [];
    return [
      {
        key: String(resource.id),
        label: resource.name,
        source: { kind: "notebook", projectId: resource.projectId, resourceId: resource.id },
      },
    ];
  });
}

export async function projectCoursewareChoices(
  projectId: number,
  databaseName: string
): Promise<CoursewareChoice[]> {
  const db = bindDatabaseCommands({ getProjectTree, getContentById }, { databaseName });
  const tree = await db.getProjectTree(projectId);
  return (
    await Promise.all(
      tree.map(async (item): Promise<CoursewareChoice[]> => {
        if (item.projectItemType === EProjectItemType.Pdf) {
          return [
            {
              key: `pdf:${item.id}`,
              label: item.title,
              source: { kind: "project-pdf", projectId, itemId: item.id },
            },
          ];
        }
        if (item.projectItemType !== EProjectItemType.Document || !item.contentId) return [];
        const content = await db.getContentById(item.contentId);
        return [
          ...new Map(
            attachments(content?.content ?? []).map(file => [file.filePath, file])
          ).values(),
        ].map(file => ({
          key: `file:${item.id}:${file.filePath}`,
          label: `${item.title} · ${file.fileName}`,
          source: { kind: "project-file", projectId, itemId: item.id, path: file.filePath },
        }));
      })
    )
  ).flat();
}

export async function loadCourseware(
  source: CoursewareSource,
  scope: {
    databaseName: string;
    connectionId?: string;
    signal: AbortSignal;
  },
  includeImages: boolean
): Promise<CoursewareReference> {
  const { signal } = scope;
  const db = bindDatabaseCommands(
    {
      getProjectTree,
      getContentById,
      getPdfById,
      getVLResourcesByProjectId,
      captureLibraryFiles,
      invoke,
    },
    scope
  );
  await ensureModule("markitdown");
  const localPath = async (path: string, fileName: string) => {
    if (!isRemote(path)) return path;
    const { context } = await db.captureLibraryFiles();
    return remoteResourceToLocal(path, fileName, context);
  };
  const readPresentation = async (path: string, fileName: string) => {
    const filePath = await localPath(path, fileName);
    signal.throwIfAborted();
    return db.invoke<CoursewareReference>("markitdown-presentation-courseware", {
      filePath,
      fileName,
      includeImages,
    });
  };
  const readPdf = (filePath: string) =>
    db.invoke<CoursewareReference>("markitdown-pdf-courseware", { filePath });
  if (source.kind === "notebook") {
    const resource = (await db.getVLResourcesByProjectId(source.projectId)).find(
      r => r.id === source.resourceId
    );
    if (!resource) throw new Error("找不到 Notebook 课件");
    if (resource.resourceType === "pdf") {
      const linked = parsePdfResourceMeta(resource.sourceMetaInfo);
      const pdf = linked ? await db.getPdfById(linked.pdfId).catch(() => null) : null;
      const path = pdf ? (pdf.isLocal ? pdf.filePath : pdf.remoteUrl) : resource.originalPath;
      return readPdf(await localPath(path, pdf?.fileName ?? resource.name));
    }
    const originalName = resource.originalPath.split(/[\\/]/).at(-1)?.split(/[?#]/)[0];
    const fileName = isOoxmlPresentation(resource.name) ? resource.name : originalName;
    if (fileName && isOoxmlPresentation(fileName))
      return readPresentation(resource.originalPath, fileName);
    throw new Error("不支持的课件格式");
  }
  const item = (await db.getProjectTree(source.projectId)).find(r => r.id === source.itemId);
  if (item?.projectItemType === EProjectItemType.Pdf && source.kind === "project-pdf") {
    const pdf = await db.getPdfById(item.refId);
    return readPdf(await localPath(pdf.isLocal ? pdf.filePath : pdf.remoteUrl, pdf.fileName));
  }
  if (item?.projectItemType === EProjectItemType.Document && source.kind === "project-file") {
    const content = await db.getContentById(item.contentId);
    const file = attachments(content?.content ?? []).find(node => node.filePath === source.path);
    if (file) {
      if (isPdf(file.fileName)) {
        const filePath = isRemote(file.filePath)
          ? await localPath(file.filePath, file.fileName)
          : (file.localFilePath ?? file.filePath);
        return readPdf(filePath);
      }
      return readPresentation(file.filePath, file.fileName);
    }
  }
  throw new Error("找不到项目课件");
}
