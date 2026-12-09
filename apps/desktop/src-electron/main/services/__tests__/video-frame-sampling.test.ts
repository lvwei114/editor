// @vitest-environment node
import { stat, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { expect, it, vi } from "vitest";
import { runMediaProcess } from "../compiler-process";
import { sampleVideoFrames } from "../video-frame-sampling";

vi.mock("../../utils/FfmpegService", () => ({ default: { ensureBinary: () => "ffmpeg" } }));
vi.mock("../compiler-process", async importOriginal => ({
  ...(await importOriginal<typeof import("../compiler-process")>()),
  runMediaProcess: vi.fn(),
}));

it.each(["failure", "abort", "no video stream"] as const)(
  "removes the extraction directory and partial frames after %s",
  async outcome => {
    const controller = new AbortController();
    const failure = new Error("could not decode video");
    let directory = "";
    vi.mocked(runMediaProcess).mockImplementationOnce(async (_binary, _args, cwd, signal) => {
      directory = cwd;
      await writeFile(path.join(cwd, "00000000.jpg"), "partial frame");
      if (outcome === "abort") {
        controller.abort();
        signal.throwIfAborted();
      }
      if (outcome === "no video stream") throw new Error("Output file does not contain any stream");
      throw failure;
    });
    const result = sampleVideoFrames("notebook.mp4", [{ startMs: 0 }], controller.signal);
    if (outcome === "abort") await expect(result).rejects.toMatchObject({ name: "AbortError" });
    else if (outcome === "no video stream") await expect(result).resolves.toEqual([[]]);
    else await expect(result).rejects.toBe(failure);
    expect(path.isAbsolute(directory)).toBe(true);
    await expect(stat(directory)).rejects.toMatchObject({ code: "ENOENT" });
  }
);

it("returns only the selected JPEG data after the temporary files are removed", async () => {
  let directory = "";
  const jpeg = await sharp({ create: { width: 16, height: 16, channels: 3, background: "white" } })
    .jpeg()
    .toBuffer();
  vi.mocked(runMediaProcess).mockImplementationOnce(async (_binary, _args, cwd) => {
    directory = cwd;
    await writeFile(path.join(cwd, "00000000.jpg"), jpeg);
    await writeFile(path.join(cwd, "00000001.jpg"), jpeg);
    return { stdout: "", log: "" };
  });
  const frames = await sampleVideoFrames(
    "lecture.mp4",
    [{ startMs: 0 }],
    new AbortController().signal
  );
  expect(frames).toEqual([
    [{ atMs: 0, dataUrl: `data:image/jpeg;base64,${jpeg.toString("base64")}` }],
  ]);
  await expect(stat(directory)).rejects.toMatchObject({ code: "ENOENT" });
});
