import { expect, it } from "vitest";
import * as Y from "yjs";
import type { Descendant } from "slate";
import { buildScopedContentUpdate, readNodeDocument, type ContentNode } from "@tau/collaboration";
import { createTestDocument } from "@tau/collaboration/src/testing/node-document";
import { encodeTauMarkdown } from "@tau/markdown";
import { prepareContentMarkdown } from "@/services/editorKit";
import { locateSection, prepareSection, sectionEdit } from "../section";

const source = { sourceId: "library", kind: "video-note" as const, entityId: "lesson" };
const id = "note-a";
const segments = [
  { start: 12_400, end: 15_000, text: "开始" },
  { start: 3_723_999, end: 3_730_000, text: "斜率" },
];
const draft = (generation: number, linked = true) =>
  prepareSection(
    "## 斜率\n\n:::info{title=定义}\n斜率为 $\\frac{y}{x}$ [01:02:04]，复习 [00:12-00:15] 与 [99:55:00]。\n:::\n\n```python\nprint('[00:12]')\n```",
    segments,
    linked ? { stamp: { source } } : { stamp: { origin: { title: "课程" } } },
    id,
    generation
  );
const paragraph = (text: string) => ({
  type: "paragraph",
  children: [{ type: "formatted", text }],
});
const flatten = (node: ContentNode): ContentNode[] => [
  node,
  ...(node.children?.flatMap(flatten) ?? []),
];

it("转录毫秒转为带视频来源的秒节点，公式、提示块和回看位置经过 Tau Markdown 往返仍可识别", async () => {
  const { content, contracts } = await draft(1);
  const markdown = encodeTauMarkdown(content as Descendant[], { metadata: { contracts } });
  const restored = await (await prepareContentMarkdown(contracts)).importDocument(markdown);
  const nodes = flatten(restored.content[0] as ContentNode);
  expect(nodes.filter(n => n.type === "video-timestamp").map(n => [n.time, n.source])).toEqual([
    [3723, source],
    [12, source],
    [3723, source],
  ]);
  expect(nodes).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ type: "callout", title: "定义" }),
      expect.objectContaining({ type: "inline-math", tex: "\\frac{y}{x}" }),
      expect.objectContaining({ type: "code-block" }),
    ])
  );
});

it("协作提交可重定位独立章节，保留同名手写内容，并拒绝覆盖生成期间的编辑", async () => {
  const doc = await createTestDocument(
    { title: "", bannerBg: "", bannerPosition: "center", content: [paragraph("AI 整理笔记")] },
    { documentId: id, baselineId: "base", epoch: 0 }
  );
  const roots = () => readNodeDocument(doc).content;
  try {
    const handwritten = roots()[0];
    const first = await draft(1);
    const add = await sectionEdit(roots(), id, null, first.content);
    Y.applyUpdate(
      doc,
      (await buildScopedContentUpdate(doc, { edits: [add], contracts: first.contracts })).update
    );
    const before = await locateSection(roots(), id);
    expect(before?.untouched).toBe(true);
    const second = await draft(2);
    const after = roots();
    const edit = await sectionEdit(after, id, before, second.content);
    // 用户在计划生成后另起一段，不应因随后提交换章而丢失。
    const margin = { ...handwritten, children: paragraph("刚补的手记").children };
    const handEdit = {
      kind: "blocks" as const,
      id: "manual",
      left: String(after[1].collabId),
      right: null,
      expected: [],
      nodes: [margin],
    };
    Y.applyUpdate(doc, (await buildScopedContentUpdate(doc, { edits: [handEdit] })).update);
    const newHandwriting = roots()[2];
    Y.applyUpdate(
      doc,
      (await buildScopedContentUpdate(doc, { edits: [edit], contracts: second.contracts })).update
    );
    expect(roots().map(n => n.videoNotesRun)).toEqual([undefined, second.run, undefined]);
    expect(roots()[2]).toEqual(newHandwriting);
    expect(roots()[0]).toEqual(handwritten);
    // 第二份提交基于已经被替换的旧范围，不能落地。
    await expect(buildScopedContentUpdate(doc, { edits: [edit] })).rejects.toThrow();
    const current = roots();
    const previous = await locateSection(current, id);
    current[1] = {
      ...current[1],
      children: [...(current[1].children ?? []), paragraph("我补的例题")],
    };
    await expect(sectionEdit(current, id, previous, first.content)).rejects.toThrow();
    const edited = await locateSection(current, id);
    const preserve = await sectionEdit(current, id, edited, first.content);
    expect(preserve).toMatchObject({ expected: [], left: newHandwriting.collabId, right: null });
  } finally {
    doc.destroy();
  }
});

it("没有有效来源时保留转录时间，不插入灰化节点", async () => {
  const nodes = (await draft(1, false)).content.flatMap(flatten);
  expect(nodes.some(n => n.type === "video-timestamp")).toBe(false);
  expect(
    nodes
      .filter(n => typeof n.text === "string")
      .map(n => n.text)
      .join(" ")
  ).toContain("[01:02:04]");
});

it("独立笔记整理只转换时间戳并保留 Notebook 音视频来源", async () => {
  const notebook = { ...source, kind: "vibe-learning-resource" as const };
  const raw = "## 课程\n\n讲解定义 [00:12]\n\n演示推导 [01:02:04]";
  const { content, contracts } = await prepareSection(
    raw,
    segments,
    { stamp: { source: notebook, origin: { title: "音视频资料" } } },
    id,
    1,
    true
  );
  const markdown = encodeTauMarkdown(content as Descendant[], { metadata: { contracts } });
  const restored = await (await prepareContentMarkdown(contracts)).importDocument(markdown);
  const nodes = (restored.content as ContentNode[]).flatMap(flatten);
  expect(nodes.some(n => n.type === "video-screenshot")).toBe(false);
  expect(nodes.filter(n => n.type === "video-timestamp").map(n => [n.time, n.source])).toEqual([
    [12, notebook],
    [3723, notebook],
  ]);
});

it.each([
  "![Slide](https://example.invalid/lecture.jpg)",
  "[截图：重要步骤]",
  "<video-screenshot>[00:00:12]</video-screenshot>",
])(
  "rejects media or screenshot markers instead of saving them in generated notes: %s",
  async raw => {
    await expect(
      prepareSection(`## 课程\n\n${raw}`, segments, { stamp: { source } }, id, 1)
    ).rejects.toThrow();
  }
);
