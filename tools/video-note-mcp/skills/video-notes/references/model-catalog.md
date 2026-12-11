# 本地转录模型目录

先向用户说明档位、预计磁盘占用和适用场景，确认后只下载选定档位。以下是便于决策的约数；不同引擎的文件大小不完全相同，实际以下载页面为准。中文或中英混合视频选多语言版，不选文件名带 `.en` 的仅英语模型。

| 档位 | 大小约 | 适用场景 |
| --- | --- | --- |
| Tiny | 75 MB | 首次快速试跑、清晰人声；术语和人名更容易错。 |
| Base | 150 MB | 通用起点：清晰的课程、讲座和访谈，兼顾速度与准确率。 |
| Small | 500 MB | 有较多专业词汇或轻微背景噪声，愿意用更长的转录时间。 |
| Medium | 1.5 GB | 长课程、口音或录音条件较复杂，机器有足够内存。 |
| Large-v3 | 3 GB | 质量优先且资源充足；不要作为未经确认的默认下载。 |

## whisper.cpp（本 MCP Server 使用）

国内优先 [ModelScope：iceCream2025/whisper.cpp](https://modelscope.cn/models/iceCream2025/whisper.cpp/files)，也可用 [Hugging Face：ggerganov/whisper.cpp](https://huggingface.co/ggerganov/whisper.cpp/tree/main)。两者都是多模型共仓，**只下载选定的单个文件，不克隆、不整仓下载**。两个来源使用相同的文件名：

| 档位 | 文件 |
| --- | --- |
| Tiny | `ggml-tiny.bin` |
| Base | `ggml-base.bin` |
| Small | `ggml-small.bin` |
| Medium | `ggml-medium.bin` |
| Large-v3 | `ggml-large-v3.bin` |

例如，用户确认 Base 后，打开仓库文件列表，只下载 `ggml-base.bin`。完成后将 `ASR_WHISPER_MODEL_PATH` 指向该文件（不是目录），按[环境配置](environment-setup.md)重新检查。环境探测只确认文件可读，不证明权重可加载；需要一小段真实音频转录成功才能确认模型可用。

## faster-whisper（仅供已有 CTranslate2 引擎的宿主参考）

这是 Tau 使用过的另一种模型格式。**`transcribe_audio` 只调用 `whisper-cli`，不能直接读取下面这些 faster-whisper 模型**；不要把它们配置到 `ASR_WHISPER_MODEL_PATH`。宿主自行用对应引擎转录后，可以把 SRT/VTT 交给 `parse_transcript`。

| 档位 | ModelScope（国内优先） | Hugging Face（备用） |
| --- | --- | --- |
| Tiny | [pengzhendong/faster-whisper-tiny](https://modelscope.cn/models/pengzhendong/faster-whisper-tiny) | [Systran/faster-whisper-tiny](https://huggingface.co/Systran/faster-whisper-tiny) |
| Base | [pengzhendong/faster-whisper-base](https://modelscope.cn/models/pengzhendong/faster-whisper-base) | [Systran/faster-whisper-base](https://huggingface.co/Systran/faster-whisper-base) |
| Small | [pengzhendong/faster-whisper-small](https://modelscope.cn/models/pengzhendong/faster-whisper-small) | [Systran/faster-whisper-small](https://huggingface.co/Systran/faster-whisper-small) |
| Medium | [pengzhendong/faster-whisper-medium](https://modelscope.cn/models/pengzhendong/faster-whisper-medium) | [Systran/faster-whisper-medium](https://huggingface.co/Systran/faster-whisper-medium) |
| Large-v3 | [pengzhendong/faster-whisper-large-v3](https://modelscope.cn/models/pengzhendong/faster-whisper-large-v3) | [Systran/faster-whisper-large-v3](https://huggingface.co/Systran/faster-whisper-large-v3) |
