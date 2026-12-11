import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { sampleVideoFrames } from "../core/frame-sampling.js";
import { timestampLabel } from "../core/transcript-chunks.js";
import { windowSchema } from "./schema.js";

export function registerSampleVideoFrames(server: McpServer) {
  server.registerTool("sample_video_frames", {
    description: "从本地视频抽取关键帧；同时返回图片时间戳和纯文本变化时刻，供非多模态宿主使用。",
    inputSchema: z.strictObject({
      videoPath: z.string().min(1),
      windows: z.array(windowSchema).min(1),
      ffmpegPath: z.string().min(1).optional(),
    }),
    outputSchema: z.object({
      frames: z.array(z.object({ atMs: z.number(), timestamp: z.string(), dataUrl: z.string() })),
      framesText: z.array(z.string()),
    }),
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, async ({ videoPath, windows, ffmpegPath }, { signal }) => {
    const groups = await sampleVideoFrames(videoPath, windows, signal, { ffmpegPath });
    const frames = groups.flat().map(frame => ({ ...frame, timestamp: timestampLabel(frame.atMs) }));
    const framesText = groups.map((group, index) => group.length
      ? `[${timestampLabel(windows[index].startMs)}–${timestampLabel(windows[index].endMs ?? windows[index].startMs)}] ${group.map(frame => `[${timestampLabel(frame.atMs)}]`).join(" ")}`
      : `[${timestampLabel(windows[index].startMs)}] 无可用画面`);
    const result = { frames, framesText };
    return { structuredContent: result, content: [{ type: "text", text: framesText.join("\n") || "没有抽取到画面。" }] };
  });
}
