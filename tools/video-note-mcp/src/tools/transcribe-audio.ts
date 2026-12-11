import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { createTranscriber } from "../core/asr.js";
import { transcriptOutputSchema } from "./schema.js";

export function registerTranscribeAudio(server: McpServer) {
  server.registerTool("transcribe_audio", {
    description: "使用本地 whisper-cli 转录视频音轨；工具入参优先于环境变量，不下载程序或模型。",
    inputSchema: z.strictObject({
      videoPath: z.string().min(1),
      modelPath: z.string().min(1).optional(),
      binary: z.string().min(1).optional(),
      language: z.string().min(1).optional(),
      ffmpegPath: z.string().min(1).optional(),
    }),
    outputSchema: transcriptOutputSchema,
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, async ({ videoPath, modelPath, binary, language, ffmpegPath }, { signal }) => {
    const transcribe = createTranscriber({
      modelPath: modelPath ?? process.env.ASR_WHISPER_MODEL_PATH ?? "",
      binary: binary ?? process.env.ASR_WHISPER_PATH,
      language: language ?? process.env.ASR_LANGUAGE,
    });
    const segments = await transcribe(videoPath, signal, ffmpegPath);
    const result = { segments, count: segments.length };
    return { structuredContent: result, content: [{ type: "text", text: JSON.stringify(result) }] };
  });
}
