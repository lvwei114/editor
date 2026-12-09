import { useCallback, useEffect, useState } from "react";
import { registerVideoPlayer } from "@/editor-extensions/video-ref/locator";
import { useNotebookMediaSource } from "@/editor-extensions/video-ref/queries";

export function useNotebookMediaLocator(
  resourceId: number,
  visible: boolean,
  onAttach: (element: HTMLVideoElement | HTMLAudioElement | null) => void
) {
  const source = useNotebookMediaSource(resourceId);
  const [media, setMedia] = useState<HTMLMediaElement | null>(null);
  useEffect(() => {
    if (!source || !media || !visible) return;
    let pending: number | undefined;
    const seek = () => {
      if (pending === undefined || media.readyState === 0) return;
      media.currentTime = Math.min(
        pending,
        Number.isFinite(media.duration) ? media.duration : pending
      );
      pending = undefined;
    };
    media.addEventListener("loadedmetadata", seek);
    const unregister = registerVideoPlayer(source, {
      kind: "page",
      isVisible: () =>
        media.isConnected && media.getClientRects().length > 0 && !media.closest("[inert]"),
      seekTo: time => {
        pending = time;
        seek();
      },
    });
    return () => {
      unregister();
      media.removeEventListener("loadedmetadata", seek);
    };
  }, [source, media, visible]);
  return useCallback(
    (element: HTMLVideoElement | HTMLAudioElement | null) => {
      setMedia(element);
      onAttach(element);
    },
    [onAttach]
  );
}
