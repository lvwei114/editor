export interface TranscriptSegment {
  startMs: number;
  endMs: number;
  text: string;
}

export interface VideoFrameWindow {
  startMs: number;
  endMs?: number;
}

export interface SampledVideoFrame {
  atMs: number;
  dataUrl: string;
}

export interface ModelEndpointConfig {
  baseUrl: string;
  apiKey?: string;
  model: string;
  input?: readonly ("text" | "image")[];
}

export type OrganizeProgress =
  | { phase: "sampling" }
  | { phase: "extracting" | "analyzing"; done: number; total: number }
  | { phase: "writing" | "merging" | "preparing"; preview?: string };
