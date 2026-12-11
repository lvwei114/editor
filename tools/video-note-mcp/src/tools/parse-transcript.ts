import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { readFile } from "node:fs/promises";
import { z } from "zod";
import { parseTranscript } from "../core/transcript.js";
import { transcriptOutputSchema } from "./schema.js";

export function registerParseTranscript(server: McpServer) {
  server.registerTool("parse_transcript", {
    description: "读取本地 SRT、WebVTT 或 Whisper JSON 字幕，返回毫秒时间段。",
    inputSchema: z.strictObject({ path: z.string().min(1) }),
    outputSchema: transcriptOutputSchema,
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, async ({ path }, { signal }) => {
    const text = await readFile(path, { encoding: "utf8", signal }).catch(() => {
      signal.throwIfAborted();
      throw new Error("无法读取字幕文件，请检查路径与文件权限。");
    });
    const segments = parseLocalTranscript(text, path);
    const result = { segments, count: segments.length };
    return { structuredContent: result, content: [{ type: "text", text: JSON.stringify(result) }] };
  });
}

function parseLocalTranscript(text: string, path: string) {
  try {
    return parseTranscript(text, path);
  } catch {
    // JSON 解析异常可能包含原始字幕片段，不能直接发给宿主。
    throw new Error("无法解析字幕，请检查文件是否为有效的 SRT、WebVTT 或 Whisper JSON。");
  }
}
