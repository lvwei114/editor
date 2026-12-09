import type { ContentNode, ScopedContentEdit } from "@tau/collaboration";
import type { Descendant } from "slate";
import type { TranscriptSegment } from "@/types";
import { isVideoSourceRef } from "@/types/video-source";
import type { VideoRefStamp } from "@/editor-extensions/video-ref/types";
import { prepareContentContracts } from "@/services/editorKit";
import { importFromMarkdown } from "@/utils/markdown";
import { projectVideoT as t } from "@/features/projects/components/ProjectView/VideoNoteView/binding";

const leaf = (text: string) => ({ type: "formatted", text });
const invalid = (): never => {
  throw new Error(t("organize.invalid"));
};

const singleTime = String.raw`(?:\d{2,}:)?\d{2,}:[0-5]\d`;
const screenshotMarker =
  /(?:[\[{]\s*(?:screenshot|video-screenshot|frame capture|截图|截圖|截帧|截幀|建议截图|建議截圖|关键画面|關鍵畫面)(?=\s*[:：\]}>])|<\/?(?:img|screenshot|video-screenshot)\b)/i;
const timeRange = String.raw`(${singleTime})(?:\s*[-–—]\s*${singleTime})?`;

function transcriptTime(segments: readonly TranscriptSegment[], duration?: number) {
  const end =
    duration && Number.isFinite(duration) && duration > 0
      ? duration
      : segments.reduce(
          (max, s) => (Number.isFinite(s.end) ? Math.max(max, s.end / 1000) : max),
          0
        );
  const starts = segments.map(s => s.start / 1000).filter(s => s >= 0 && s <= end);
  return (label: string) => {
    const requested = Math.min(
      end,
      label.split(":").reduce((seconds, part) => seconds * 60 + Number(part), 0)
    );
    const closest = starts.reduce<number | undefined>(
      (nearest, start) =>
        nearest === undefined || Math.abs(start - requested) < Math.abs(nearest - requested)
          ? start
          : nearest,
      undefined
    );
    return Math.floor(closest ?? requested);
  };
}

// 媒体节点只由宿主生成；不要信任模型写出的来源、URL 或其他自定义指令。
const supported = new Set([
  "paragraph",
  "header",
  "blockquote",
  "callout",
  "inline-math",
  "block-math",
  "code-block",
  "code-step",
  "list-item",
  "bulleted-list",
  "numbered-list",
  "ordered-list",
  "unordered-list",
  "table",
  "table-row",
  "table-cell",
  "divider",
]);

export interface OrganizeMedia {
  stamp?: VideoRefStamp;
  duration?: number;
}

export async function prepareSection(
  raw: string,
  segments: readonly TranscriptSegment[],
  media: OrganizeMedia,
  documentId: string,
  generation: number,
  standalone = false
) {
  if (!raw.trim() || /[\f\b]/.test(raw)) invalid();
  const nodes = importFromMarkdown(raw.trim()) as ContentNode[];
  const stamp = isVideoSourceRef(media.stamp?.source) ? media.stamp : undefined;
  const snap = transcriptTime(segments, media.duration);
  const timestamp = (time: number): ContentNode => ({
    type: "video-timestamp",
    time,
    ...stamp,
    children: [leaf("")],
  });
  const references = new RegExp(String.raw`\[${timeRange}\]`, "g");
  function transform(node: ContentNode, inCode = false): ContentNode[] {
    if (typeof node.text === "string") {
      if (inCode || node.code) return [node];
      if (screenshotMarker.test(node.text)) invalid();
      if (!stamp) return [node];
      const result: ContentNode[] = [];
      let cursor = 0;
      for (const hit of node.text.matchAll(references)) {
        result.push(
          { ...node, text: node.text.slice(cursor, hit.index) || "\uFEFF" },
          timestamp(snap(hit[1]))
        );
        cursor = hit.index + hit[0].length;
      }
      return result.length
        ? [...result, { ...node, text: node.text.slice(cursor) || "\uFEFF" }]
        : [node];
    }
    if (!supported.has(String(node.type))) invalid();
    return [
      {
        ...node,
        ...(node.children
          ? {
              children: node.children.flatMap(child =>
                transform(child, inCode || node.type === "code-block")
              ),
            }
          : {}),
      },
    ];
  }
  const body = nodes.flatMap(node => transform(node));
  if (!body.length) invalid();
  const document = await (
    await prepareContentContracts()
  ).createDocument(
    (standalone
      ? body
      : [
          { type: "detail", title: t("organize.section"), open: true, children: body },
        ]) as Descendant[]
  );
  const content = document.content as ContentNode[];
  const run = crypto.randomUUID();
  for (const node of content)
    Object.assign(node, {
      videoNotesOwner: documentId,
      videoNotesGeneration: generation,
      videoNotesRun: run,
    });
  content[0].videoNotesDigest = await sectionDigest(standalone ? content : content[0]);
  return { content, run, contracts: document.contracts };
}

// 属性顺序和折叠状态不是正文变化。忽略行内节点两侧编辑器自动补的光标占位。
async function sectionDigest(section: ContentNode | ContentNode[]) {
  const payloadOf = (node: ContentNode) => {
    const payload = { ...node };
    delete payload.videoNotesDigest;
    delete payload.open;
    return payload;
  };
  const payload = Array.isArray(section) ? section.map(payloadOf) : payloadOf(section);
  const json = JSON.stringify(payload, (key, value) => {
    if (key === "collabId") return undefined;
    if (key === "children" && Array.isArray(value))
      return value.filter(
        child => typeof child.text !== "string" || child.text.replace(/\uFEFF/g, "") !== ""
      );
    if (value && typeof value === "object" && !Array.isArray(value))
      return Object.fromEntries(
        Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      );
    return value;
  });
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(json));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

export async function locateSection(roots: ContentNode[], documentId: string) {
  const owned = roots.filter(
    n =>
      n.videoNotesOwner === documentId &&
      typeof n.videoNotesRun === "string" &&
      Number.isSafeInteger(n.videoNotesGeneration)
  );
  if (!owned.length) return null;
  const generation = owned.reduce((max, n) => Math.max(max, Number(n.videoNotesGeneration)), 0);
  const newest = owned.filter(n => n.videoNotesGeneration === generation);
  const node = newest[0];
  const index = roots.indexOf(node);
  const digest = await sectionDigest(node.type === "detail" && newest.length === 1 ? node : newest);
  return {
    index,
    ids: newest.map(n => n.collabId),
    generation,
    digest,
    untouched: digest === node.videoNotesDigest && newest.every((n, i) => roots[index + i] === n),
  };
}

export async function sectionEdit(
  roots: ContentNode[],
  documentId: string,
  before: Awaited<ReturnType<typeof locateSection>>,
  content: ContentNode[]
): Promise<ScopedContentEdit> {
  const current = await locateSection(roots, documentId);
  if (
    JSON.stringify(before?.ids) !== JSON.stringify(current?.ids) ||
    before?.digest !== current?.digest ||
    before?.untouched !== current?.untouched
  )
    throw new Error(t("organize.conflict"));
  // 已在任务开始前手改的章节视为手写内容；另加新版，绝不删除原块。
  const first = current?.untouched ? current.index : roots.length;
  const last = current?.untouched ? first + current.ids.length : first;
  if (roots.some(n => typeof n.collabId !== "string")) throw new Error(t("organize.conflict"));
  return {
    kind: "blocks",
    id: crypto.randomUUID(),
    left: (roots[first - 1]?.collabId as string) ?? null,
    right: (roots[last]?.collabId as string) ?? null,
    expected: roots.slice(first, last) as (ContentNode & { collabId: string })[],
    nodes: content,
  };
}
