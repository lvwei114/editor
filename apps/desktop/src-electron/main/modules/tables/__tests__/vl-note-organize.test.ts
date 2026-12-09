import Database from "better-sqlite3";
import { expect, it, vi } from "vitest";
import schema from "@tau/db-schema/schema/main.sql?raw";
import type { Descendant } from "slate";
import type { ContentNode } from "@tau/collaboration";
import {
  locateSection,
  prepareSection,
  sectionEdit,
} from "@/components/VideoNotePanel/organize/section";
import Content from "../content";
import { ContentIdentityTable } from "../content-identity";
import Projects from "../vibe-learning-project";
import { onlineVideoRef } from "@/types/online-video";
import Resources from "../vibe-learning-resource";
import Notes from "../vl-note";
import VideoSources from "../video-source";
import type { CreateOrganizedVLNote } from "@/types/vibe-learning";

vi.mock("electron");
vi.mock("../../video-note-index-queue");

it("首次发布原子绑定到来源；重名、改名和迟到的另一份生成结果不能改变绑定", async () => {
  const db = new Database(":memory:");
  try {
    db.exec(schema);
    ContentIdentityTable.establishBaseline(db);
    const projectId = Projects.create(db, { title: "课程", desc: [] }).id;
    const resource = () =>
      Resources.createResource(db, {
        projectId,
        resourceType: "audio",
        originalPath: "lesson.m4a",
        name: "课程",
        sourceMetaInfo: JSON.stringify({ url: "original" }),
      });
    const first = resource(),
      second = resource();
    const segments = [{ start: 1000, end: 2000, text: "定义" }];
    db.prepare("UPDATE vibe_learning_resources SET transcript_segments=?").run(
      JSON.stringify(segments)
    );
    const owner = `notebook:${projectId}:resource:${first.id}`;
    const reference = VideoSources.notebookReference(db, first.id)!;
    expect(VideoSources.status(db, [reference])[0]).toMatchObject({
      state: "notebook-media",
      projectId,
      resourceId: first.id,
    });
    const draft = (generation: number) =>
      prepareSection(
        "## 概念\n\n定义 [00:00:01]",
        segments,
        { stamp: { source: reference } },
        owner,
        generation,
        true
      );
    const { content, contracts } = await draft(1);
    const input: CreateOrganizedVLNote = {
      projectId,
      resourceId: first.id,
      title: "课程 · 整理笔记",
      segments,
      content: content as Descendant[],
      contracts,
    };
    expect(
      Notes.createOrganized(db, { ...input, segments: [{ ...segments[0], text: "旧字幕" }] })
    ).toBeNull();
    db.exec(
      "CREATE TRIGGER fail_link BEFORE UPDATE OF source_meta_info ON vibe_learning_resources BEGIN SELECT RAISE(ABORT, 'cannot link'); END;"
    );
    expect(() => Notes.createOrganized(db, input)).toThrow("cannot link");
    expect(Notes.listByProjectId(db, projectId)).toEqual([]);
    expect(db.prepare("SELECT id FROM contents").all()).toEqual([]);
    db.exec("DROP TRIGGER fail_link");
    const created = Notes.createOrganized(db, input)!;
    const saved = Content.getContentById(db, created.contentId)!;
    const stored = saved.content as ContentNode[];
    expect(stored.some(node => node.type === "detail")).toBe(false);
    const before = await locateSection(stored, owner);
    expect(before).toMatchObject({ untouched: true, generation: 1 });
    const replacement = await draft(2);
    const edit = await sectionEdit(stored, owner, before, replacement.content);
    expect(edit).toMatchObject({ expected: stored, nodes: replacement.content });
    const modified = [
      stored[0],
      { type: "paragraph", collabId: "handwritten", children: [{ text: "补充" }] },
      ...stored.slice(1),
    ];
    await expect(sectionEdit(modified, owner, before, replacement.content)).rejects.toThrow();
    const preserve = await sectionEdit(
      modified,
      owner,
      await locateSection(modified, owner),
      replacement.content
    );
    expect(preserve).toMatchObject({ expected: [], left: stored.at(-1)?.collabId });
    Notes.update(db, { id: created.id, title: "我的复习稿" });
    expect(Notes.createOrganized(db, input)).toBeNull();
    expect(Notes.organizeSource(db, projectId, second.id)?.note).toBeNull();
    const source = Notes.organizeSource(db, projectId, first.id)!;
    expect(onlineVideoRef(JSON.parse(source.resource.sourceMetaInfo!))).toEqual({
      url: "original",
    });
    expect(source.note).toMatchObject({
      id: created.id,
      contentId: created.contentId,
      title: "我的复习稿",
    });
  } finally {
    db.close();
  }
});
