# 视频笔记 MCP Server

适用于支持本地 stdio MCP Server 和 Agent Skill 的宿主。MCP 工具负责解析字幕和课件、抽帧、本地转录及格式化；[视频笔记 Skill](skills/video-notes/SKILL.md) 指导宿主 Agent 用这些材料撰写中文笔记。Server 不调用云端模型、不需要 API Key，也不会自动安装程序或下载模型。

## 首次使用

1. **安装与构建。** 需要 Node.js 22.12 或更新版本，建议使用 Node 22 LTS 的最新补丁版。在 `tools/video-note-mcp` 中执行：

   ```sh
   pnpm install
   pnpm build
   ```

   `bin/video-note-mcp.mjs` 依赖 `dist/` 中的构建产物，首次使用前必须完成构建。
2. **注册 MCP Server。** 将 `node` 和 `bin/video-note-mcp.mjs` 的绝对路径分别填入宿主的 `command`、`args`；参见[宿主配置示例](skills/video-notes/references/environment-setup.md#宿主的-mcp-配置)，可按需添加 FFmpeg 与 Whisper 路径。宿主找不到 `node` 时使用其绝对路径。
3. **注册 Skill。** 按宿主规则加载整个 `skills/video-notes/` 目录（包括 `references/`）。例如支持项目级 `.claude/skills/` 的宿主，可把目录复制为 `.claude/skills/video-notes/`；这不代替 MCP 注册。重载后，选择 `video-notes` 或请 Agent 把本地视频整理成中文笔记。给出视频、现成字幕和可选课件的绝对路径。Skill 的首个工具调用应是 `check_environment`。

分发时不要只复制 `bin` 入口或尝试把运行时打成单个 JS 文件：`sharp` 的平台原生二进制及 `@embedpdf/engine` 的 WASM 是运行时资产，不能随本方案打成单文件。应保留独立子包的目录结构、构建产物和适用于目标平台的依赖。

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
