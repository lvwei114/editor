# video-note-cli

把本地视频、字幕和可选课件整理成 Markdown 学习笔记。不需要安装 Tau 桌面端。

## 安装和整理

在本目录使用 Node.js 22.12+ 和 pnpm 11：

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

- `--transcript` 省略时按 `.srt`、`.vtt`、`.json` 查找视频同名字幕。JSON 须为含 `segments` 的 Whisper 格式。缺字幕或没有有效字幕段时直接退出，不会抽帧、读取课件或请求模型。
- `--vision-mode auto` 优先把画面发给支持图片的整理模型（设置 `ORGANIZER_SUPPORTS_IMAGES=true`）；否则用 `VISION_MODEL` 描述画面，再把描述交给整理模型。`describe` 优先走描述模型，`transcript` 跳过抽帧。没有可用视觉模型时只使用字幕和课件文本。
- `VISION_BASE_URL` 留空时使用整理模型的地址和认证；若填写独立地址且需认证，请单独填 `VISION_API_KEY`。字幕、相关课件文本及选中的视频帧会按上述模式发送给你配置的模型服务。
- 需要抽帧时请先安装 FFmpeg。查找顺序：`--ffmpeg-path` → `FFMPEG_PATH` → 系统 `PATH`。既可填写完整可执行文件路径，也可填写 `ffmpeg` 这样的命令名。
- `--courseware` 支持 PPTX 的逐页正文和讲者备注，按与字幕的相关性选取参考页。课件索引只缓存在本次运行的内存中。PDF（含扫描版）和损坏课件会提示并跳过。
- 默认输出与视频同级的 `<视频文件名>.notes.md`，使用 GitHub/Obsidian Callout。`--format tau` 保留 Tau 容器块。`--keep-drafts` 会在输出同级的 `.drafts/` 中为本次运行建立子目录，归并失败也保留已写好的草稿。
- 进度写到标准错误；交互式终端还显示流式预览。`Ctrl+C` 取消生成，退出码为 `130`。请仅在信任这些模型服务时发送私人资料。

## 核心库与验证

`src/core/index.ts` 导出 `organizeVideoNotes(options)`：接收本地输入路径、模型配置、`AbortSignal` 和可选的进度、提示、草稿回调，返回完整的 Markdown，不负责写入最终输出文件。

```sh
pnpm vitest run
pnpm exec tsc --noEmit
```
