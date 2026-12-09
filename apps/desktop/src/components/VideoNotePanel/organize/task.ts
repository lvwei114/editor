import type { ContentNode } from "@tau/collaboration";
import {
  getAudioNoteById,
  getAudioNoteItemById,
  getAudioNoteReference,
} from "@/commands/audio-notes";
import { getVideoNoteById } from "@/commands/video-notes";
import { getVideoSourceReference } from "@/commands/video-source";
import { getVideoNoteItemById } from "@/commands/video-note-item";
import { applyScopedContentEdit, readContentEditState } from "@/commands/content";
import { bindDatabaseCommands } from "@/services/command-context";
import { projectVideoT as t } from "@/features/projects/components/ProjectView/VideoNoteView/binding";
import type { VideoRefStamp } from "@/editor-extensions/video-ref/types";
import type { MediaNoteItem } from "@/components/MediaNote/MediaNotesStage";
import type { TranscriptSegment } from "@/types";
import { locateSection, prepareSection, sectionEdit, type OrganizeMedia } from "./section";
import { generateDraft, type TranscriptRun } from "./generate";
import { projectFrameSource } from "./vision";
import type { VideoFrameSource } from "../../../../shared/video-frame-sampling";
export type { TranscriptRun } from "./generate";

interface OrganizeOptions extends TranscriptRun {
  media: "video" | "audio";
  ownerId: number;
  note: MediaNoteItem;
  stamp: VideoRefStamp;
}
type PreparedSection = Awaited<ReturnType<typeof prepareSection>>;
export interface SectionTarget {
  owner: string;
  generation: number;
  standalone?: boolean;
  save: (draft: PreparedSection) => Promise<void>;
}
export async function organizeTranscript(
  segments: TranscriptSegment[],
  entityId: string,
  media: OrganizeMedia,
  target: SectionTarget,
  run: TranscriptRun,
  frameSource?: VideoFrameSource
) {
  if (!segments.some(s => s.text.trim())) throw new Error(t("organize.needTranscript"));
  const raw = await generateDraft(segments, entityId, run, frameSource);
  run.progress({ phase: "preparing", preview: raw });
  const draft = await prepareSection(
    raw,
    segments,
    media,
    target.owner,
    target.generation,
    target.standalone
  );
  run.signal.throwIfAborted();
  await target.save(draft);
}

export async function existingSectionTarget(
  db: {
    readContentEditState: typeof readContentEditState;
    applyScopedContentEdit: typeof applyScopedContentEdit;
  },
  contentId: number,
  original: Awaited<ReturnType<typeof readContentEditState>>,
  owner: string,
  checkSource: () => Promise<boolean>,
  { signal, committing }: TranscriptRun,
  standalone = false
): Promise<SectionTarget> {
  const before = await locateSection(original.content as ContentNode[], owner);
  return {
    owner,
    generation: (before?.generation ?? 0) + 1,
    standalone,
    async save({ content, run, contracts }) {
      for (let attempt = 0; attempt < 2; attempt++) {
        const [current, valid] = await Promise.all([
          db.readContentEditState(contentId),
          checkSource(),
        ]);
        if (
          !valid ||
          original.identity.documentId !== current.identity.documentId ||
          original.identity.baselineId !== current.identity.baselineId ||
          original.identity.epoch !== current.identity.epoch
        )
          throw new Error(t("organize.conflict"));
        const edit = await sectionEdit(current.content as ContentNode[], owner, before, content);
        signal.throwIfAborted();
        committing();
        const request = {
          ...current.identity,
          operationId: crypto.randomUUID(),
          scope: { edits: [edit], contracts },
        };
        let outcome = await db.applyScopedContentEdit(contentId, request);
        if (outcome.status === "pending")
          outcome = await db.applyScopedContentEdit(contentId, request);
        if (outcome.status === "conflict") continue;
        if (outcome.status === "rejected")
          throw new Error(
            t(outcome.reason === "UNDO_LIMIT" ? "organize.tooLarge" : "organize.conflict")
          );
        const saved = await db.readContentEditState(contentId);
        if (
          saved.revision !== current.revision &&
          (saved.content as ContentNode[]).some(n => n.videoNotesRun === run)
        )
          return;
        throw new Error(t("organize.unconfirmed"));
      }
      throw new Error(t("organize.conflict"));
    },
  };
}

export async function organizeMediaNote({ media, ownerId, note, stamp, ...run }: OrganizeOptions) {
  const db = bindDatabaseCommands(
    {
      getVideoNoteById,
      getVideoSourceReference,
      getVideoNoteItemById,
      getAudioNoteById,
      getAudioNoteReference,
      getAudioNoteItemById,
      readContentEditState,
      applyScopedContentEdit,
    },
    { databaseName: run.databaseName, connectionId: run.connectionId, signal: run.signal }
  );
  const readMedia = () =>
    media === "audio" ? db.getAudioNoteById(ownerId) : db.getVideoNoteById(ownerId);
  const video = media === "video" ? db.getVideoNoteById(ownerId) : undefined;
  const { contentId } = note;
  const [mediaNote, original, source] = await Promise.all([
    video ?? readMedia(),
    db.readContentEditState(contentId),
    media === "audio" ? db.getAudioNoteReference(ownerId) : db.getVideoSourceReference(ownerId),
  ]);
  const segments = mediaNote?.transcriptSegments;
  if (!segments?.length) throw new Error(t("organize.needTranscript"));
  const readItem = async () => {
    if (media === "audio") {
      const entry = await db.getAudioNoteItemById(note.id);
      return entry?.audioNoteId === ownerId ? entry : null;
    }
    const entry = await db.getVideoNoteItemById(note.id);
    return entry?.videoNoteId === ownerId ? entry : null;
  };
  const target = await existingSectionTarget(
    db,
    contentId,
    original,
    original.identity.documentId,
    async () => {
      const [item, latest] = await Promise.all([readItem(), readMedia()]);
      return (
        item?.contentId === contentId &&
        JSON.stringify(segments) === JSON.stringify(latest?.transcriptSegments)
      );
    },
    run
  );
  return organizeTranscript(
    segments,
    `${media}:${ownerId}`,
    { stamp: source ? { source, origin: stamp.origin ?? { title: note.title } } : undefined },
    target,
    run,
    projectFrameSource((await video)?.metaInfo)
  );
}
