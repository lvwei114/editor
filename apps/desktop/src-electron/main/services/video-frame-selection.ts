import type { VideoFrameWindow } from "../../../shared/video-frame-sampling";

export const frameGrid = { width: 64, height: 36 };
interface GridFrame {
  grid: Uint8Array;
}

function changedSlide(a: Uint8Array, b: Uint8Array): boolean {
  const { width, height } = frameGrid;
  const size = 4;
  let changed = 0;
  for (let y = 0; y < height; y += size) {
    for (let x = 0; x < width; x += size) {
      let delta = 0;
      for (let dy = 0; dy < size; dy++) {
        for (let dx = 0; dx < size; dx++) {
          const index = (y + dy) * width + x + dx;
          delta += Math.abs(a[index] - b[index]);
        }
      }
      if (delta > 9 * size ** 2) changed++;
    }
  }
  // A corner webcam or cursor usually affects only a minority of blocks.
  return changed > (width * height * 0.16) / size ** 2;
}

export function retainSlideAnchors<T extends GridFrame>(frames: readonly T[]): T[] {
  const first = frames[0];
  if (!first) return [];
  let anchor = first;
  let previous = first;
  const result = [first];
  const retainPrevious = () => {
    if (previous.grid.some((value, i) => value !== anchor.grid[i])) result.push(previous);
  };
  for (let index = 1; index < frames.length; index++) {
    const frame = frames[index];
    if (changedSlide(anchor.grid, frame.grid)) {
      const next = frames[index + 1];
      if (next && !changedSlide(anchor.grid, next.grid)) continue;
      retainPrevious();
      result.push(frame);
      anchor = frame;
    }
    previous = frame;
  }
  retainPrevious();
  return result;
}

export function alignVideoFrames<T extends { atMs: number }>(
  frames: readonly T[],
  windows: readonly VideoFrameWindow[]
): T[][] {
  let cursor = 0;
  return windows.map(({ startMs, endMs = Infinity }) => {
    while (cursor < frames.length && frames[cursor].atMs < startMs) cursor++;
    const start = cursor;
    while (cursor < frames.length && frames[cursor].atMs < endMs) cursor++;
    return frames.slice(start, cursor);
  });
}

export function capVideoFrames<T>(frames: readonly T[], cap: number): T[] {
  if (cap <= 0) return [];
  if (frames.length <= cap) return [...frames];
  const last = frames.length - 1;
  if (cap === 1) return [frames[Math.floor(last / 2)]];
  return Array.from({ length: cap }, (_, i) => frames[Math.round((i * last) / (cap - 1))]);
}
