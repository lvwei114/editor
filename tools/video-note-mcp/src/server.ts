import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { registerCheckEnvironment } from "./tools/check-environment.js";
import { registerFormatNotes } from "./tools/format-notes.js";

export async function startServer() {
  const server = new McpServer({ name: "video-note-mcp", version: "0.1.0" });
  registerCheckEnvironment(server);
  registerFormatNotes(server);
  await server.connect(new StdioServerTransport());
}
