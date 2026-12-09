import type { VideoRef } from "@tau/plugins";

export type VideoFrameSource =
  | { kind: "local"; path: string }
  | { kind: "http"; url: string }
  | { kind: "online"; providerId: string; ref: VideoRef; title?: string };

export interface VideoFrameWindow {
  startMs: number;
  endMs?: number;
}

export interface SampledVideoFrame {
  atMs: number;
  dataUrl: string;
}

export type VideoFrameProgress = { phase: "caching"; percent?: number } | { phase: "sampling" };
