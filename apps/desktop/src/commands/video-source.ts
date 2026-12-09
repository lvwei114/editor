import { invoke, off, on } from "@/electron";
import { bindDatabaseCommands, type CommandScope } from "@/services/command-context";
import { withModule } from "./module-init";
import type {
  SampledVideoFrame,
  VideoFrameProgress,
  VideoFrameSource,
  VideoFrameWindow,
} from "../../shared/video-frame-sampling";
import type {
  VideoNoteSharing,
  ProjectVideoSourceRef,
  NotebookMediaSourceRef,
  VideoSourceRef,
  VideoSourceStatus,
  VideoSourceUsage,
  VideoDeleteTarget,
  VideoDeleteImpact,
} from "@/types/video-source";

export const getVideoSourceReference = (videoNoteId: number): Promise<ProjectVideoSourceRef> =>
  invoke("video-source:reference", videoNoteId);

export const getNotebookMediaSourceReference = (
  resourceId: number
): Promise<NotebookMediaSourceRef | null> => invoke("video-source:notebook-reference", resourceId);

export const getVideoSourceStatus = (sources: VideoSourceRef[]): Promise<VideoSourceStatus[]> =>
  invoke("video-source:status", sources);

export const inferVideoSource = (contentId: number): Promise<ProjectVideoSourceRef | null> =>
  invoke("video-source:infer", contentId);

export const relinkLocalVideoSource = (
  source: VideoSourceRef,
  filePath: string
): Promise<{ references: number }> => invoke("video-source:relink-local", { source, filePath });

export const getVideoSourceUsage = (videoNoteId: number): Promise<VideoSourceUsage> =>
  invoke("video-source:usage", videoNoteId);

export const getVideoNoteSharing = (contentId: number): Promise<VideoNoteSharing> =>
  invoke("video-source:note-sharing", contentId);

export const getVideoDeleteImpact = (target: VideoDeleteTarget): Promise<VideoDeleteImpact> =>
  target.kind === "video" && !target.videoIds
    ? getVideoSourceUsage(target.id).then(usage => ({ ...usage, retainedContents: 0 }))
    : invoke("video-source:delete-impact", target);

export const sampleVideoFrames = (
  source: VideoFrameSource,
  windows: VideoFrameWindow[],
  signal: AbortSignal,
  progress: (progress: VideoFrameProgress) => void,
  scope?: CommandScope
) =>
  withModule("video-frames", async () => {
    signal.throwIfAborted();
    const id = crypto.randomUUID();
    const listener = (_event: unknown, requestId: string, update: VideoFrameProgress) => {
      if (requestId === id && !signal.aborted) progress(update);
    };
    const cancel = () => void invoke("video-frames:cancel", id).catch(() => undefined);
    on("video-frames:progress", listener);
    signal.addEventListener("abort", cancel, { once: true });
    try {
      const scoped = bindDatabaseCommands({ invoke }, scope);
      const frames = await scoped.invoke<SampledVideoFrame[][]>(
        "video-frames:sample",
        id,
        source,
        windows
      );
      signal.throwIfAborted();
      return frames;
    } catch (error) {
      signal.throwIfAborted();
      throw error;
    } finally {
      off("video-frames:progress", listener);
      signal.removeEventListener("abort", cancel);
    }
  });
