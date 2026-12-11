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
  | { phase: "preparing" | "sampling" | "transcribing" }
  | { phase: "caching"; total: number }
  | { phase: "analyzing" | "writing"; done: number; total: number; delta?: string }
  | { phase: "merging"; delta?: string };
