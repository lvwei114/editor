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

- `check_environment`：不需参数。检查 FFmpeg、`whisper-cli` 和本地模型文件，返回可用能力及缺失项的下载与配置提示。能力标记表示依赖已就绪，不表示本版本已对外开放抽帧或转录工具。
- `format_notes`：传入 `{ "markdown": "…", "format": "callout" }` 将 Tau 提示块转换为 GitHub / Obsidian Callout；传 `"tau"` 保留原格式。

## 本地媒体依赖

把以下可选环境变量设置在 **MCP Server 进程** 上；宿主启动目录不固定，建议使用绝对路径：

| 环境变量 | 用途 |
| --- | --- |
| `FFMPEG_PATH` | [FFmpeg](https://ffmpeg.org/download.html) 可执行文件；未设置时从 `PATH` 查找 `ffmpeg`。 |
| `ASR_WHISPER_PATH` | [whisper-cli](https://github.com/ggml-org/whisper.cpp/releases) 可执行文件；未设置时从 `PATH` 查找 `whisper-cli`。 |
| `ASR_WHISPER_MODEL_PATH` | 本地 [whisper.cpp 模型](https://huggingface.co/ggerganov/whisper.cpp)文件；中文请选择多语言模型，如 `ggml-base.bin`，不要选 `.en` 模型。 |

未配置这些依赖时，仍能使用 `format_notes`；有文本层的 PDF 和 PPTX 解析也不依赖 FFmpeg 或 ASR。
