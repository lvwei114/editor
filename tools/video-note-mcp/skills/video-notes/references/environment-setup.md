# 环境配置与故障排查

先调用 `check_environment({})`。只为需要的能力安装依赖：抽帧需要 FFmpeg，本地转录同时需要 FFmpeg、`whisper-cli` 和兼容的模型文件。已有字幕时可不安装媒体依赖，直接解析字幕和课件。

## FFmpeg

| 系统 | 安装方式 |
| --- | --- |
| Windows | `winget install --id Gyan.FFmpeg --exact`；或从 [FFmpeg 官方下载页](https://ffmpeg.org/download.html) 选择 Windows 构建，解压后取 `bin/ffmpeg.exe`。把 `bin` 加入 `PATH`，或配置 `FFMPEG_PATH`。 |
| macOS | 已装 Homebrew 时用 `brew install ffmpeg`。 |
| Debian / Ubuntu | `sudo apt update` 后执行 `sudo apt install ffmpeg`。 |

安装后重新打开宿主并确认 `ffmpeg -version` 可用。终端能执行但 MCP 找不到时，通常是宿主没有继承终端的 `PATH`；在 MCP 配置中填 `FFMPEG_PATH` 的绝对路径。

## whisper.cpp 与模型

1. 到 [whisper.cpp Releases](https://github.com/ggml-org/whisper.cpp/releases)，选系统和架构相符的发行包；解压后保留 `whisper-cli`（Windows 为 `whisper-cli.exe`）及同目录运行库。没有适用的预编译包时，按 [whisper.cpp 上游构建说明](https://github.com/ggml-org/whisper.cpp#quick-start) 构建，或改走现成字幕路径。
2. 先让用户按[模型目录](model-catalog.md)选档，再从 ModelScope 或 Hugging Face 下载指定的 `ggml-*.bin` 单文件。不要将模型存放到仓库里。
3. 配置下列环境变量并重启 MCP Server。确认 `whisper-cli --help` 可执行，且 `check_environment` 返回 `canTranscribe: true`，再用短音频试转录。环境检查不校验模型权重内容。

| 变量 | 值 |
| --- | --- |
| `FFMPEG_PATH` | FFmpeg 可执行文件的绝对路径；未设时查找 `PATH` 中的 `ffmpeg`。 |
| `ASR_WHISPER_PATH` | `whisper-cli` 可执行文件的绝对路径；未设时查找 `PATH`。 |
| `ASR_WHISPER_MODEL_PATH` | 下载完成并可读的 `ggml-*.bin` 文件绝对路径，不是文件夹。 |
| `ASR_LANGUAGE` | 可选，转录语音的语言，例如 `zh`；未设时自动识别。 |

## 宿主的 MCP 配置

分发 ZIP 已预构建，解压后只需安装运行依赖；若直接从源码使用，则在 `tools/video-note-mcp` 中执行 `pnpm install` 和 `pnpm build`。将以下条目加入宿主的本地 stdio MCP 配置。路径是 Windows 示例，请换成本机真实的绝对路径；`command` 可执行文件若不在宿主 `PATH`，也用绝对路径。按需填写 `env`，没有对应程序或模型就省略该项；不要照抄虚构路径。

```json
{
  "mcpServers": {
    "video-note": {
      "command": "node",
      "args": ["C:/projects/editor/tools/video-note-mcp/bin/video-note-mcp.mjs"],
      "env": {
        "FFMPEG_PATH": "C:/tools/ffmpeg/bin/ffmpeg.exe",
        "ASR_WHISPER_PATH": "C:/tools/whisper.cpp/whisper-cli.exe",
        "ASR_WHISPER_MODEL_PATH": "C:/models/whisper/ggml-base.bin"
      }
    }
  }
}
```

`mcpServers` 是常见的 JSON 形状，宿主实际配置格式以其文档为准。配置 MCP 只会注册工具；还需按宿主规则注册或复制整个 [`video-notes` Skill](../SKILL.md) 目录，保留 `references/`。更新配置后重载宿主，再调用 `check_environment`，而不是只在终端检查。

## 下载或加载失败

- **网络超时、域名解析或访问限制**：确认官方发布页或镜像可达；ModelScope 不通时尝试 Hugging Face，反之亦可。只能手动下载时，明确告知用户文件名和目标位置。
- **磁盘不足**：按档位预留空间，也给下载中的临时文件和转录音轨留余量；空间不够时请用户改选较小档位或存储位置。
- **权限或路径不对**：选当前用户可写的目录，确认运行 MCP 的账号也能读取文件；检查是否误填了解压目录、模型目录或下载中的临时文件。
- **文件损坏、格式或架构不匹配**：确认模型是多语言 ggml `.bin`，而不是 HTML 错误页或 faster-whisper 权重；核对发布方提供的大小或校验值（若有），确认二进制与系统架构匹配。下载完成和真实转录成功是两回事。
- **仍不可用**：说明卡在哪一步，不反复静默重试、不改用未经授权的云端转录；请用户提供 SRT/VTT 后继续。
