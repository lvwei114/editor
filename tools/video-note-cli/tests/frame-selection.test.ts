import { expect, it } from "vitest";
import {
  alignVideoFrames,
  capVideoFrames,
  frameGrid,
  retainSlideAnchors,
} from "../src/core/frame-selection.js";

function frame(atMs: number, background: number, patch?: "cursor" | "annotation") {
  const { width, height } = frameGrid;
  const grid = new Uint8Array(width * height).fill(background);
  if (patch === "cursor") grid[0] = 255;
  if (patch === "annotation") {
    for (let y = 8; y < 12; y++) grid.fill(255, y * width + 8, y * width + 28);
  }
  return { atMs, grid };
}

it("ignores a transient flash and preserves the annotated end and stable start of a slide transition", () => {
  const initial = frame(0, 100);
  const annotation = frame(45_000, 100, "annotation");
  const newSlide = frame(60_000, 200);
  expect(
    retainSlideAnchors([
      initial,
      frame(15_000, 100, "cursor"),
      frame(30_000, 255),
      annotation,
      newSlide,
      frame(75_000, 200),
    ]).map(item => item.atMs)
  ).toEqual([initial.atMs, annotation.atMs, newSlide.atMs]);
  expect(retainSlideAnchors([initial, frame(15_000, 100)])).toEqual([initial]);
});

it("assigns frames on boundaries to only the following window and caps with chronological coverage", () => {
  const frames = [0, 15, 30, 45, 60, 75, 90, 105].map(atMs => ({ atMs }));
  const groups = alignVideoFrames(frames, [
    { startMs: 0, endMs: 60 },
    { startMs: 60, endMs: 60 },
    { startMs: 60, endMs: 90 },
    { startMs: 90 },
  ]);
  expect(groups.map(group => group.map(frame => frame.atMs))).toEqual([
    [0, 15, 30, 45],
    [],
    [60, 75],
    [90, 105],
  ]);
  expect(capVideoFrames(groups[0], 2).map(frame => frame.atMs)).toEqual([0, 45]);
  expect(capVideoFrames(groups[2], 2)).toEqual(groups[2]);
});
