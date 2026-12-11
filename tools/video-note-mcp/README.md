# 视频笔记 MCP Server

适用于支持本地 stdio MCP Server 和 Agent Skill 的宿主。MCP 工具负责解析字幕和课件、抽帧、本地转录及格式化；[视频笔记 Skill](skills/video-notes/SKILL.md) 指导宿主 Agent 用这些材料撰写中文笔记。Server 不调用云端模型、不需要 API Key，也不会自动安装程序或下载模型。

## 快速上手（下载 ZIP）

**想让 AI 助手自动配置？把 [INSTALL.md](INSTALL.md) 交给它，对它说：「按这份说明帮我装好这个 MCP 工具。」** 它会探测环境，征询配置权限，再从宿主验收。

1. **解压并安装依赖。** 需要 Node.js 22.12 或更新版本。在解压得到的 `video-note-mcp/` 目录运行 `npm install --prod`（等效：`npm install --omit=dev`）。ZIP 已包含预构建的 `dist/`，**不用 build**。
2. **注册工具和 Skill。** 将 Node 和 `bin/video-note-mcp.mjs` 的实际绝对路径分别作为宿主的 `command` 和 `args`，然后按宿主规则安装 `skills/video-notes/`（保留 `references/`）。配置、备份和常见宿主入口见 [安装引导](INSTALL.md)。FFmpeg 和 Whisper 可按需补装，不影响已有字幕的基础用法。
3. **开始整理。** 重载宿主后，让 Agent 调用 `check_environment`，再使用 `video-notes`。提供本地视频、现成字幕和可选课件的绝对路径，Agent 会按 Skill 整理成以中文为主的 Markdown 笔记。

## 从源码运行或打包

在 `tools/video-note-mcp` 执行 `pnpm install`。从源码运行前执行 `pnpm build`；要生成分发 ZIP，改用 `node build.mjs`，它会重新构建并写入 `dist-package/video-note-mcp-<version>.zip`。

这是 **ZIP 分发**，包保留 `private: true`，不发布到 npm Registry。ZIP 不含 `node_modules`：`sharp` 的平台原生二进制和 `@embedpdf/engine` 的 WASM 是运行时资产，本包不是单文件 JS；接收方应在目标机器安装运行依赖。许可与上游署名见 [LICENSE](LICENSE)。

## 可用工具

- `check_environment`：不需参数。检查 FFmpeg、`whisper-cli` 和本地模型文件，返回可用能力及缺失项的安装提示。
- `parse_transcript`：传入 `{ path }` 读取 SRT、WebVTT 或 Whisper JSON；返回 `segments` 与 `count`，时间戳以毫秒计。
- `plan_chunks`：传入 `{ segments, mode }`。`text`（默认）返回带时间戳的文字块，`visual` 返回 `{ startMs, endMs? }` 时间窗。不带结束时间的末窗延伸到视频结尾。
- `sample_video_frames`：传入 `{ videoPath, windows, ffmpegPath? }`，返回 JPEG `frames` 和纯文本 `framesText`。不能读取图片的宿主可以直接用时间提示；无画面时仍会收到提示。
- `extract_courseware`：传入 `{ path, includeImages? }`，返回 PDF 或 PPTX 的文字页；PPTX 可选返回内嵌图片。无文本层的 PDF 返回 `scanned: true` 和说明，不自动做 OCR。
- `transcribe_audio`：传入 `{ videoPath, modelPath?, binary?, language?, ffmpegPath? }` 用本地 `whisper-cli` 转录，返回 `segments` 与 `count`。显式参数优先于环境变量；没有模型时不会启动抽音。
- `format_notes`：传入 `{ "markdown": "…", "format": "callout" }` 将 Tau 提示块转换为 GitHub / Obsidian Callout；传 `"tau"` 保留原格式。

## 缺少本地依赖时

有现成字幕就可以用字幕和课件整理，不要求 FFmpeg、Whisper 或多模态模型。抽帧需要 FFmpeg；无字幕自动转录还需要 `whisper-cli` 和兼容权重。参看[环境配置与排障](skills/video-notes/references/environment-setup.md)和[中文转录模型目录](skills/video-notes/references/model-catalog.md)；没有可用转录途径时请提供 SRT/VTT。
