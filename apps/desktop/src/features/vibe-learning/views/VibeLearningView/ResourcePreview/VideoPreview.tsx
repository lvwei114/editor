import { useMemo, useRef } from "react";
import { VideoPlayer } from "@tau/shared";
import { useNotebookMediaLocator } from "./useNotebookMediaLocator";
import { useMediaCitation } from "./useMediaCitation";
import LocalVideo from "@/components/LocalVideo";
import OnlineVideoLoader from "@/components/OnlineVideoLoader";
import TranscriptPanel from "@/components/MediaTranscript/TranscriptPanel";
import { useTranscriptSync } from "@/components/MediaTranscript/useTranscriptSync";
import { useOnlineVideo } from "@/hooks/useOnlineVideo";
import { useVideoNoteSource } from "@/components/VideoNotePanel/useVideoNoteSource";
import { isOnlineVideoSourceType, type VLResource } from "@/types/vibe-learning";
import { isDirectMediaUrl } from "@/utils/localMediaPath";
import type { CitationJumpRequest } from "../stage/MarkdownReader";

interface VideoPreviewProps {
  resource: VLResource;
  visible?: boolean;
  jumpTarget?: CitationJumpRequest | null;
}

const VideoPreview: React.FC<VideoPreviewProps> = ({ resource, jumpTarget, visible = true }) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const segments = resource.transcriptSegments;
  const { sourceType, sourceMetaInfo, originalPath } = resource;

  const onlineMeta = useMemo(() => {
    if (!sourceType || !isOnlineVideoSourceType(sourceType) || !sourceMetaInfo) return undefined;
    try {
      const parsed = JSON.parse(sourceMetaInfo) as Record<string, unknown>;
      return { ...parsed, type: sourceType } as Record<string, unknown> & {
        type: typeof sourceType;
      };
    } catch {
      return undefined;
    }
  }, [sourceType, sourceMetaInfo]);

  const online = useOnlineVideo(onlineMeta);
  const remoteMeta =
    !onlineMeta && /^https?:\/\//i.test(originalPath) && !isDirectMediaUrl(originalPath)
      ? { type: "remote" as const, url: originalPath }
      : undefined;
  const remote = useVideoNoteSource(remoteMeta);

  const {
    currentSegmentIndex,
    transcriptContainerRef,
    segmentRefsMap,
    handleSegmentClick,
    setMediaRef: setSyncMediaRef,
  } = useTranscriptSync({ segments, mediaRef: videoRef });

  const { citedIndex, setMediaRef } = useMediaCitation({
    resource,
    jumpTarget,
    setMediaRef: setSyncMediaRef,
    segmentRefsMap,
  });
  const attachMedia = useNotebookMediaLocator(resource.id, visible, setMediaRef);

  const renderPlayer = () => {
    if (onlineMeta) {
      if (online.loading || online.error || !online.videoUrl) {
        return (
          <OnlineVideoLoader
            providerId={onlineMeta.type}
            cover={typeof onlineMeta.thumbnail === "string" ? onlineMeta.thumbnail : undefined}
            coverKey={String(onlineMeta.title ?? originalPath)}
            framed
            loading={online.loading}
            error={online.error}
            streamProgress={online.streamProgress}
            onRetry={online.retry}
          />
        );
      }
      if (online.mode === "stream" || online.mode === "hls") {
        return (
          <VideoPlayer
            ref={attachMedia}
            src={online.videoUrl}
            persistKey={originalPath}
            crossOrigin="anonymous"
            className="w-full"
          />
        );
      }
      return <LocalVideo ref={attachMedia} src={online.videoUrl} className="w-full" />;
    }
    if (remoteMeta) {
      if (!remote.ready || !remote.src) return remote.loader;
      if (remote.useLocalVideo)
        return <LocalVideo ref={attachMedia} src={remote.src} className="w-full" />;
      return (
        <VideoPlayer
          ref={attachMedia}
          src={remote.src}
          persistKey={originalPath}
          crossOrigin="anonymous"
          className="w-full"
        />
      );
    }
    if (!originalPath) return null;
    return <LocalVideo ref={attachMedia} src={originalPath} className="w-full" />;
  };

  return (
    <div className="flex h-full flex-col">
      <div className="mx-auto w-full max-w-[760px] shrink-0 px-6 pb-3">{renderPlayer()}</div>
      <TranscriptPanel
        segments={segments}
        currentSegmentIndex={currentSegmentIndex}
        citedIndex={citedIndex}
        containerRef={transcriptContainerRef}
        segmentRefsMap={segmentRefsMap}
        onSegmentClick={handleSegmentClick}
      />
    </div>
  );
};

export default VideoPreview;
