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
