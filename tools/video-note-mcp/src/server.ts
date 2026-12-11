import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { registerCheckEnvironment } from "./tools/check-environment.js";
import { registerFormatNotes } from "./tools/format-notes.js";
import { registerParseTranscript } from "./tools/parse-transcript.js";
import { registerPlanChunks } from "./tools/plan-chunks.js";
import { registerSampleVideoFrames } from "./tools/sample-video-frames.js";
import { registerExtractCourseware } from "./tools/extract-courseware.js";
import { registerTranscribeAudio } from "./tools/transcribe-audio.js";

export function createServer() {
  const server = new McpServer({ name: "video-note-mcp", version: "0.1.0" });
  registerCheckEnvironment(server);
  registerFormatNotes(server);
  registerParseTranscript(server);
  registerPlanChunks(server);
  registerSampleVideoFrames(server);
  registerExtractCourseware(server);
  registerTranscribeAudio(server);
  return server;
}

export async function startServer() {
  await createServer().connect(new StdioServerTransport());
}
