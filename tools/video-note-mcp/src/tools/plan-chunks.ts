import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { transcriptChunks, visualTranscriptWindows } from "../core/transcript-chunks.js";
import { segmentSchema, windowSchema } from "./schema.js";

export function registerPlanChunks(server: McpServer) {
  server.registerTool("plan_chunks", {
    description: "将字幕拆成文字起草分段，或用于关键帧抽取的视觉时间窗。",
    inputSchema: z.strictObject({
      segments: z.array(segmentSchema),
      mode: z.enum(["text", "visual"]).default("text"),
    }),
    outputSchema: z.object({ chunks: z.union([z.array(z.string()), z.array(windowSchema)]) }),
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, ({ segments, mode }) => {
    const chunks = mode === "text"
      ? transcriptChunks(segments)
      : visualTranscriptWindows(segments).map(({ startMs, endMs }) =>
        endMs === undefined ? { startMs } : { startMs, endMs });
    const result = { chunks };
    return { structuredContent: result, content: [{ type: "text", text: JSON.stringify(result) }] };
  });
}
