import type { Descendant } from "slate";
import { getNotebookMediaSourceReference } from "@/commands/video-source";
import { createOrganizedVLNote, getVLOrganizeSource } from "@/commands/vibe-learning";
import { readContentEditState, applyScopedContentEdit } from "@/commands/content";
import { bindDatabaseCommands } from "@/services/command-context";
import {
  existingSectionTarget,
  organizeTranscript,
  type SectionTarget,
  type TranscriptRun,
} from "@/components/VideoNotePanel/organize/task";
import { notebookFrameSource } from "@/components/VideoNotePanel/organize/vision";
import { projectVideoT as t } from "@/features/projects/components/ProjectView/VideoNoteView/binding";

export async function organizeResource(
  projectId: number,
  resourceId: number,
  title: string,
  run: TranscriptRun
) {
  const { databaseName, connectionId, signal } = run;
  const db = bindDatabaseCommands(
    {
      createOrganizedVLNote,
      getVLOrganizeSource,
      readContentEditState,
      applyScopedContentEdit,
      getNotebookMediaSourceReference,
    },
    { databaseName, connectionId, signal }
  );
  const source = await db.getVLOrganizeSource(projectId, resourceId);
  const segments = source?.resource.transcriptSegments;
  if (!source || !segments?.length) throw new Error(t("organize.needTranscript"));
  const reference = await db.getNotebookMediaSourceReference(resourceId);
  const owner = `notebook:${projectId}:resource:${resourceId}`;
  const existing = source.note;
  let note = existing;
  const target: SectionTarget = existing
    ? await existingSectionTarget(
        db,
        existing.contentId,
        await db.readContentEditState(existing.contentId),
        owner,
        async () => {
          const latest = await db.getVLOrganizeSource(projectId, resourceId);
          return (
            latest?.note?.id === existing.id &&
            latest.note.contentId === existing.contentId &&
            JSON.stringify(latest.resource.transcriptSegments) === JSON.stringify(segments)
          );
        },
        run,
        true
      )
    : {
        owner,
        generation: 1,
        standalone: true,
        async save({ content, contracts }) {
          run.committing();
          note = await db.createOrganizedVLNote({
            projectId,
            resourceId,
            title,
            segments,
            content: content as Descendant[],
            contracts,
          });
        },
      };
  await organizeTranscript(
    segments,
    owner,
    {
      duration: source.resource.duration ?? undefined,
      stamp: reference ? { source: reference, origin: { title: source.resource.name } } : undefined,
    },
    target,
    run,
    notebookFrameSource(source.resource)
  );
  if (!note) throw new Error(t("organize.conflict"));
  return note;
}
