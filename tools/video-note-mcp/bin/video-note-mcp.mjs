#!/usr/bin/env node

import { existsSync } from "node:fs";

const entry = new URL("../dist/server.js", import.meta.url);
if (!existsSync(entry)) {
  console.error("请先在 video-note-mcp 目录安装依赖并运行 pnpm build。");
  process.exitCode = 1;
} else {
  try {
    const { startServer } = await import(entry.href);
    await startServer();
  } catch {
    console.error("无法启动 video-note-mcp，请检查依赖是否安装并重新构建。");
    process.exitCode = 1;
  }
}
