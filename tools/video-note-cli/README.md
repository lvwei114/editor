# video-note-cli

独立的 Node.js 视频笔记核心库与 CLI 骨架，不依赖 Tau 桌面端。当前提供字幕解析、视频抽帧与去重、视觉路由判断、PPTX 课件提取及写作提示词，尚不生成笔记。

在本目录使用 Node.js 22.12+ 和 pnpm 11：

```sh
pnpm install
pnpm test
pnpm typecheck
node bin/video-note.mjs --help
```

`src/core/index.ts` ??????????????????????????

- `parseTranscript(text, fileName)` 解析 SRT、WebVTT 或 Whisper JSON（顶层 `segments`）。返回按开始时间排序的毫秒区间；跳过无效区间和空字幕，不填补时间。有效但无可用段落的输入返回空数组；不支持的扩展名、损坏的 JSON 或缺少 `segments` 会报错。
- `sampleVideoFrames(filePath, windows, signal, { ffmpegPath })` 接收本地媒体路径和按时间顺序排列的不重叠窗口。FFmpeg 优先使用显式路径（后续 CLI 的 `--ffmpeg-path`），其次使用 `FFMPEG_PATH`，最后从系统 `PATH` 启动。不自动下载 FFmpeg；本机实用抽帧需预装。
- `extractCourseware(filePath)` 当前仅从 PPTX 提取逐页 Markdown，底层 `parseOoxmlPresentation` 也可读取内嵌图像。PDF 会明确报错，尚不支持。
- `.env.example` 是后续模型适配的配置模板。本阶段不会自动读取 `.env` 或向模型发出请求。
