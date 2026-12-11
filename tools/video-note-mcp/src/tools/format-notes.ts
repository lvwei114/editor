import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { formatVideoNotes } from "../core/format.js";

export function registerFormatNotes(server: McpServer) {
  server.registerTool("format_notes", {
    description: "将笔记里的 Tau 提示块转换成 GitHub / Obsidian Callout，或保留 Tau 格式。",
    inputSchema: z.strictObject({ markdown: z.string(), format: z.enum(["callout", "tau"]) }),
    outputSchema: z.object({ markdown: z.string() }),
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, ({ markdown, format }) => {
    const formatted = formatVideoNotes(markdown, format);
    return { structuredContent: { markdown: formatted }, content: [{ type: "text", text: formatted }] };
  });
}
