把本地视频、音频和课件整理成中文 Markdown 笔记的 MCP Server，配一份指导宿主 Agent 的 Skill。Server 只做本地媒体与文档处理，不调用云端模型、不需要 API Key。

## 拿到就能用

1. 下载并解压 `video-note-mcp-0.1.0.zip`
2. 对你的 AI 助手说：**「按 INSTALL.md 帮我装好这个 MCP 工具」**

`dist/` 已预构建，无需自行 build。`INSTALL.md` 是写给 Agent 读的安装引导，它会自己探测路径、备份并合并宿主配置、安装 Skill，最后调用 `check_environment` 验证。

## 七个工具

| 工具 | 作用 |
| --- | --- |
| `check_environment` | 探测 FFmpeg / whisper-cli / 模型，返回可用能力与安装提示 |
| `parse_transcript` | 解析 SRT / WebVTT / Whisper JSON，毫秒时间戳 |
| `plan_chunks` | 按文字或视觉模式分窗 |
| `sample_video_frames` | 抽关键帧，同时返回纯文本时间提示 |
| `extract_courseware` | 读 PPTX / PDF 文字页，扫描版明确标注 |
| `transcribe_audio` | 本地 whisper-cli 转录，音频不出本机 |
| `format_notes` | Tau 提示块 ↔ GitHub / Obsidian Callout |

## 依赖是可选的

**有现成字幕就能用**，不需要 FFmpeg、Whisper 或多模态模型。

- 抽帧需要 FFmpeg
- 无字幕自动转录还需要 whisper-cli 与 ggml 模型
- 宿主不支持看图时，用 `framesText` 定位时间，或跳过抽帧

模型下载请先选档位（Tiny 75 MB / Base 150 MB / Small 500 MB / Medium 1.5 GB / Large-v3 3 GB），Base 是通用起点。

## 环境要求

Node.js >= 22.12（建议 22 LTS）。解压后需执行 `npm install --prod` 安装运行依赖——`sharp` 的平台原生二进制与 `@embedpdf/engine` 的 WASM 无法打成单文件。

## 已知限制

- 仅在 Windows 验证；macOS / Linux 未复测
- 未用真实 Whisper 权重做端到端转录验证
- 扫描版 PDF 不做 OCR，会明确提示跳过
- Cheerio 依赖链有 4 项中危告警（`npm audit`），未强制降级

## 许可

PolyForm Noncommercial 1.0.0 — **仅限非商业用途**。核心算法与 Skill 为 LvWei 原创；`media-process.ts` 的部分子进程处理改编自 [LastKnightCoder/editor](https://github.com/LastKnightCoder/editor)，已保留其 Required Notice。
