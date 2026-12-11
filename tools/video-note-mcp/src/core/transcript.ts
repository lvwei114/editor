import { extname } from "node:path";
import type { TranscriptSegment } from "./types.js";

const entities: Record<string, string> = {
  amp: "&",
  apos: "'",
  "#39": "'",
  gt: ">",
  lt: "<",
  nbsp: " ",
  quot: '"',
};

function cleanCueText(text: string): string {
  return text
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(
      /<(?:\/?(?:b|i|u|s|font|ruby|rt|v|c|lang)(?:[ .\t][^<>]*)?|(?:\d+:)?\d{2}:\d{2}\.\d{3})>/gi,
      ""
    )
    .replace(/&(amp|apos|#39|gt|lt|nbsp|quot);/gi, (_, name: string) => entities[name.toLowerCase()])
    .split("\n")
    .map(line => line.trim())
    .filter(Boolean)
    .join("\n");
}

function parseClockMs(clock: string): number {
  const match = /^(?:(\d+):)?(\d{2}):(\d{2})[.,](\d{1,3})$/.exec(clock);
  if (!match) return NaN;
  const [, hours = "0", minutes, seconds, fraction] = match;
  if (Number(minutes) > 59 || Number(seconds) > 59) return NaN;
  const wholeSeconds = (Number(hours) * 60 + Number(minutes)) * 60 + Number(seconds);
  return wholeSeconds * 1000 + Number(fraction.padEnd(3, "0"));
}

function makeSegment(startMs: number, endMs: number, text: string): TranscriptSegment[] {
  if (
    !Number.isSafeInteger(startMs) ||
    !Number.isSafeInteger(endMs) ||
    startMs < 0 ||
    endMs <= startMs ||
    !text
  ) {
    return [];
  }
  return [{ startMs, endMs, text }];
}

function parseCues(text: string, webVtt: boolean): TranscriptSegment[] {
  const timeline = webVtt
    ? /^(\S+)\s*-->\s*(\S+)(?:[ \t]+.*)?$/
    : /^(\S+)\s*-->\s*(\S+)$/;
  const blocks = text.replace(/\r\n?/g, "\n").split(/\n[ \t]*\n/);
  return blocks.flatMap((block, index) => {
    const lines = block.trim().split("\n");
    const first = lines[0].trim();
    if (
      webVtt && (
        (index === 0 && /^WEBVTT(?:[ \t]|$)/.test(first)) ||
        /^NOTE(?:[ \t]|$)/.test(first) ||
        ((first === "STYLE" || first === "REGION") && !timeline.test(lines[1]?.trim() ?? ""))
      )
    ) return [];
    const timingIndex = first.includes("-->") ? 0 : 1;
    const match = timeline.exec(lines[timingIndex]?.trim() ?? "");
    if (!match) return [];
    return makeSegment(
      parseClockMs(match[1]),
      parseClockMs(match[2]),
      cleanCueText(lines.slice(timingIndex + 1).join("\n"))
    );
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseWhisper(json: string): TranscriptSegment[] {
  const document: unknown = JSON.parse(json);
  if (!isRecord(document) || !Array.isArray(document.segments)) {
    throw new Error("Whisper JSON 必须包含 segments 数组。");
  }
  const segments: unknown[] = document.segments;
  return segments.flatMap(segment => {
    if (!isRecord(segment)) return [];
    const { start, end, text } = segment;
    if (
      typeof start !== "number" ||
      typeof end !== "number" ||
      typeof text !== "string" ||
      start < 0
    ) {
      return [];
    }
    return makeSegment(Math.round(start * 1000), Math.round(end * 1000), text.trim());
  });
}

export function parseTranscript(text: string, fileName: string): TranscriptSegment[] {
  const content = text.replace(/^\uFEFF/, "").trim();
  const extension = extname(fileName).toLowerCase();
  let segments: TranscriptSegment[];
  switch (extension) {
    case ".srt":
    case ".vtt":
      segments = parseCues(content, extension === ".vtt");
      break;
    case ".json":
      segments = parseWhisper(content);
      break;
    default:
      throw new Error(`不支持的字幕格式：${extension || "无扩展名"}`);
  }
  return segments.sort((left, right) => left.startMs - right.startMs);
}
