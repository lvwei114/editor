import type { TranscriptSegment, VideoFrameWindow } from "./types.js";

const directLimit = 32_000;
const chunkLimit = 20_000;
const chunkDuration = 25 * 60_000;

interface TranscriptChunk extends VideoFrameWindow {
  text: string;
}

export function timestampLabel(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map(part => String(part).padStart(2, "0"))
    .join(":");
}

function transcriptLines(segments: readonly TranscriptSegment[]) {
  return segments.flatMap(({ text, startMs }) => {
    const normalized = text.trim().replace(/\s+/g, " ");
    return normalized ? [{ startMs, text: `[${timestampLabel(startMs)}] ${normalized}` }] : [];
  }).sort((left, right) => left.startMs - right.startMs);
}

function splitLines(lines: TranscriptChunk[], splitByTime = false): TranscriptChunk[] {
  const chunks: TranscriptChunk[] = [];
  let current: TranscriptChunk | undefined;
  for (const line of lines) {
    if (
      current &&
      (current.text.length + 1 + line.text.length > chunkLimit ||
        (splitByTime && line.startMs - current.startMs >= chunkDuration))
    ) {
      chunks.push(current);
      current = undefined;
    }
    if (current) {
      current.text += `\n${line.text}`;
      continue;
    }
    const prefix = `[${timestampLabel(line.startMs)}] `;
    let text = line.text;
    while (text.length > chunkLimit) {
      const boundary = /[\uD800-\uDBFF]/.test(text[chunkLimit - 1]) ? chunkLimit - 1 : chunkLimit;
      chunks.push({ startMs: line.startMs, text: text.slice(0, boundary) });
      text = prefix + text.slice(boundary);
    }
    current = { startMs: line.startMs, text };
  }
  if (current) chunks.push(current);
  return chunks;
}

export function transcriptChunks(segments: readonly TranscriptSegment[]): string[] {
  const lines = transcriptLines(segments);
  if (!lines.length) return [];
  const full = lines.map(line => line.text).join("\n");
  return full.length <= directLimit ? [full] : splitLines(lines, true).map(chunk => chunk.text);
}

export function visualTranscriptWindows(segments: readonly TranscriptSegment[]): TranscriptChunk[] {
  const lines = transcriptLines(segments);
  const windows: TranscriptChunk[] = [];
  let cursor = 0;
  let previousEnd = 0;
  while (cursor < lines.length) {
    const from = cursor;
    const startMs = Math.floor(lines[from].startMs / chunkDuration) * chunkDuration;
    const endMs = startMs + chunkDuration;
    // One empty window keeps frames during silence without iterating through timecode gaps.
    if (startMs > previousEnd) windows.push({ startMs: previousEnd, endMs: startMs, text: "" });
    cursor++;
    while (cursor < lines.length && lines[cursor].startMs < endMs) cursor++;
    const parts = splitLines(lines.slice(from, cursor));
    parts[0].startMs = startMs;
    for (const [index, part] of parts.entries()) {
      windows.push({
        ...part,
        endMs: parts[index + 1]?.startMs ?? (cursor < lines.length ? endMs : undefined),
      });
    }
    previousEnd = endMs;
  }
  return windows;
}
