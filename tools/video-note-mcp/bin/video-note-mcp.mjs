#!/usr/bin/env node

import { existsSync } from "node:fs";

const entry = new URL("../dist/server.js", import.meta.url);
if (!existsSync(entry)) {
  console.error("缺少 dist/server.js：分发包请重新完整解压；只有源码版需要 pnpm build。");
  process.exitCode = 1;
} else {
  try {
    const { startServer } = await import(entry.href);
    await startServer();
  } catch {
    console.error("无法启动 video-note-mcp，请核对 Node 版本和运行依赖；使用分发包时请在解压目录运行 npm install --prod。");
    process.exitCode = 1;
  }
}
