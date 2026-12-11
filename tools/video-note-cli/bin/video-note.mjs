#!/usr/bin/env node

const args = process.argv.slice(2);
if (args.length === 0 || (args.length === 1 && ["--help", "-h"].includes(args[0]))) {
  console.log("video-note：核心模块已就绪，笔记整理命令尚未实现。\n用法：video-note --help");
} else {
  console.error("笔记整理命令尚未实现，请运行 video-note --help。");
  process.exitCode = 2;
}
