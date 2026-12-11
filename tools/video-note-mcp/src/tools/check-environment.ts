import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { checkEnvironment } from "../env.js";

const availability = z.discriminatedUnion("available", [
  z.object({ available: z.literal(true), path: z.string(), version: z.string().optional() }),
  z.object({ available: z.literal(false), hint: z.string() }),
]);

export function registerCheckEnvironment(server: McpServer) {
  server.registerTool("check_environment", {
    description: "检查本地 FFmpeg、whisper-cli 和模型文件，报告可用能力和安装提示。",
    inputSchema: z.strictObject({}),
    outputSchema: z.object({
      ffmpeg: availability,
      transcriber: availability,
      model: availability,
      capabilities: z.object({
        canSampleFrames: z.boolean(),
        canTranscribe: z.boolean(),
        canParseCourseware: z.literal(true),
      }),
    }),
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, async () => {
    const report = await checkEnvironment();
    return { structuredContent: { ...report }, content: [{ type: "text", text: JSON.stringify(report) }] };
  });
}
