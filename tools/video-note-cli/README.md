# video-note-cli

把本地视频、字幕和可选课件整理成 Markdown 学习笔记。不需要安装 Tau 桌面端。

## 安装和整理

在本目录使用 Node.js 22.12+ 和 pnpm 11。**首次使用前先执行 `pnpm build`**；修改 TypeScript 源码后也需要重新构建，以更新命令入口：

```sh
pnpm install
pnpm build
node bin/video-note.mjs --help
```

把 `.env.example` 复制为当前工作目录的 `.env`，填写 `ORGANIZER_BASE_URL` 和 `ORGANIZER_MODEL`；服务需要认证时再填写 `ORGANIZER_API_KEY`。Base URL 填 OpenAI-compatible API 的前缀（例如以 `/v1` 结尾），也可以直接填完整的 `/chat/completions` 地址。已设置的环境变量优先于 `.env`。不要提交真实密钥。

```sh
node bin/video-note.mjs organize lesson.mp4 --transcript lesson.srt --courseware lesson.pptx --out lesson.md
node bin/video-note.mjs organize lesson.mp4 --vision-mode transcript --format tau --keep-drafts
```

- `--transcript` 省略时按 `.srt`、`.vtt`、`.json` 查找视频同名字幕。JSON 须为含 `segments` 的 Whisper 格式。没有字幕文件时，仅在配置了 ASR 的情况下自动转录；未配 ASR 就先退出。已找到但无法解析、为空或路径无效的字幕会报错，不自动转录。
- `--vision-mode auto` 优先把画面发给支持图片的整理模型（设置 `ORGANIZER_SUPPORTS_IMAGES=true`）；否则用 `VISION_MODEL` 描述画面，再把描述交给整理模型。`describe` 优先走描述模型，`transcript` 不抽帧，也不发送课件图片。没有可用视觉模型时只使用字幕和课件文本。
- `VISION_BASE_URL` 留空时使用整理模型的地址和认证；若填写独立地址且需认证，请单独填 `VISION_API_KEY`。字幕、相关课件文本、选中的视频帧和相关 PPTX 页附图会按上述模式发送给你配置的模型服务。
- 需要抽帧或自动转录时请先安装 FFmpeg。查找顺序：`--ffmpeg-path` → `FFMPEG_PATH` → 系统 `PATH`。既可填写完整可执行文件路径，也可填写 `ffmpeg` 这样的命令名。
- `--courseware` 支持 PPTX（正文、讲者备注、嵌入图片）和带文本层的 PDF。程序按与字幕的相关性选取参考页，课件索引只保留到本次运行结束。纯扫描件不做 OCR，无文本层的 PDF 或损坏课件会提示并跳过，不影响生成笔记。
- 默认输出与视频同级的 `<视频文件名>.notes.md`，使用 GitHub/Obsidian Callout。`--format tau` 保留 Tau 容器块。`--keep-drafts` 会在输出同级的 `.drafts/` 中为本次运行建立子目录，归并失败也保留已写好的草稿。
- 进度写到标准错误；交互式终端还显示流式预览。`Ctrl+C` 取消生成，退出码为 `130`。请仅在信任这些模型服务时发送私人资料。

## 没有字幕：自动转录

在 `.env` 中选择一种 ASR 后端。两种方式都需要 FFmpeg，使用视频的第一条音轨；中间音频不会保存到输出目录。

| 方式 | 配置 |
| --- | --- |
| OpenAI 兼容转录服务 | `ASR_BACKEND=openai`，`ASR_BASE_URL` 填 API 前缀（如以 `/v1` 结尾）或完整 `/audio/transcriptions` 路径，按需填写 `ASR_API_KEY`。`ASR_MODEL` 默认 `whisper-1`；服务必须返回 `verbose_json` 的片段时间戳。较长音频会切段上传。 |
| 本地 whisper.cpp | `ASR_BACKEND=whisper-cli`，`ASR_WHISPER_MODEL_PATH` 填本地模型文件路径，确保 `whisper-cli` 在 `PATH` 中，或指定 `ASR_WHISPER_PATH`。转录不上传音频，但后续写作仍会向整理模型发送字幕。 |

`ASR_LANGUAGE` 可指定语言（例如 `zh` 或 `en`）；留空由后端检测。`ASR_BACKEND` 留空时不会自动转录。真实密钥只通过当前进程环境或本地 `.env` 配置，不要提交。

## 批量整理目录

```sh
node bin/video-note.mjs batch ./lessons --concurrency 2 --keep-drafts
```

- 只处理该目录内的常见视频文件（包括 MP4、MOV、MKV、WebM），不递归。以视频文件名去掉扩展名后的部分匹配同名字幕（SRT → VTT → Whisper JSON）和课件（PPTX → PDF）。没有字幕时遵循上面的 ASR 设置。
- 每个视频写出同级的 `<视频文件名>.notes.md`。若多条视频会写同一个输出路径，则这些任务报错，不互相覆盖。
- `--concurrency` 设置同时运行的任务数，默认为 2，可设 1–8；批量进度按视频标记，不交错显示流式正文。也可使用 `--vision-mode`、`--format` 和 `--ffmpeg-path`。
- 个别失败不影响其余视频。处理结束会列出成功与失败；有失败时退出码为 `1`，全部成功时为 `0`。`Ctrl+C` 取消在途任务并停止接收新任务，已写出的笔记不会删除。

## 核心库与验证

`src/core/index.ts` 导出 `organizeVideoNotes(options)`：接收本地输入路径、模型配置、`AbortSignal` 和可选的进度、提示、草稿回调，返回完整的 Markdown，不负责写入最终输出文件。

```sh
pnpm vitest run
pnpm exec tsc --noEmit
pnpm run build
```
