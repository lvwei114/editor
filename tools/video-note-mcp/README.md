# 视频笔记 MCP Server

适用于能启动本地 stdio MCP Server 的宿主。环境探测和 Markdown 格式化不调用模型，不需要 API Key；视觉路由和笔记撰写由宿主 Agent 决定。工具不会自动安装程序或下载模型。

## 构建与启动

需要 Node.js 22.12 或更新版本。在 `tools/video-note-mcp` 中运行：

```sh
pnpm install
pnpm build
```

将 MCP 宿主的启动命令设为 `node`，参数填入 `bin/video-note-mcp.mjs` 的绝对路径。配置示例：

```json
{
  "mcpServers": {
    "video-note": {
      "command": "node",
      "args": ["C:/projects/editor/tools/video-note-mcp/bin/video-note-mcp.mjs"]
    }
  }
}
```

## 可用工具

- `check_environment`：不需参数。检查 FFmpeg、`whisper-cli` 和本地模型文件，返回可用能力及缺失项的安装提示。
- `parse_transcript`：传入 `{ path }` 读取 SRT、WebVTT 或 Whisper JSON；返回 `segments` 与 `count`，时间戳以毫秒计。
- `plan_chunks`：传入 `{ segments, mode }`。`text`（默认）返回带时间戳的文字块，`visual` 返回 `{ startMs, endMs? }` 时间窗。不带结束时间的末窗延伸到视频结尾。
- `sample_video_frames`：传入 `{ videoPath, windows, ffmpegPath? }`，返回 JPEG `frames` 和纯文本 `framesText`。不能读取图片的宿主可以直接用时间提示；无画面时仍会收到提示。
- `extract_courseware`：传入 `{ path, includeImages? }`，返回 PDF 或 PPTX 的文字页；PPTX 可选返回内嵌图片。无文本层的 PDF 返回 `scanned: true` 和说明，不自动做 OCR。
- `transcribe_audio`：传入 `{ videoPath, modelPath?, binary?, language?, ffmpegPath? }` 用本地 `whisper-cli` 转录，返回 `segments` 与 `count`。显式参数优先于环境变量；没有模型时不会启动抽音。
- `format_notes`：传入 `{ "markdown": "…", "format": "callout" }` 将 Tau 提示块转换为 GitHub / Obsidian Callout；传 `"tau"` 保留原格式。

## 本地媒体依赖

把以下可选环境变量设置在 **MCP Server 进程** 上；宿主启动目录不固定，建议使用绝对路径：

| 环境变量 | 用途 |
| --- | --- |
| `FFMPEG_PATH` | [FFmpeg](https://ffmpeg.org/download.html) 可执行文件；未设置时从 `PATH` 查找 `ffmpeg`。 |
| `ASR_WHISPER_PATH` | [whisper-cli](https://github.com/ggml-org/whisper.cpp/releases) 可执行文件；未设置时从 `PATH` 查找 `whisper-cli`。 |
| `ASR_WHISPER_MODEL_PATH` | 本地 [whisper.cpp 模型](https://huggingface.co/ggerganov/whisper.cpp)文件；中文请选择多语言模型，如 `ggml-base.bin`，不要选 `.en` 模型。 |

`ASR_LANGUAGE` 可指定转录语言，如 `zh`；省略时自动检测。没有 FFmpeg 或本地模型，仍可用现成字幕和课件整理笔记：字幕解析、分窗、课件解析和 Markdown 格式化不依赖这两个组件。
