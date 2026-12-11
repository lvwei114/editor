import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../src/server.js";

export async function withMcpClient(run: (client: Client) => Promise<void>) {
  const server = createServer();
  const client = new Client({ name: "video-note-test", version: "1" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  try {
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    await run(client);
  } finally {
    await Promise.all([client.close(), server.close()]);
  }
}

export async function withFixtureDirectory(prefix: string, run: (directory: string) => Promise<void>) {
  const fixtures = join(import.meta.dirname, "..", ".tmp");
  await mkdir(fixtures, { recursive: true });
  const directory = await mkdtemp(join(fixtures, prefix));
  try {
    await run(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
