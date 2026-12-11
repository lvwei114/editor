import { mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, extname, join, resolve } from "node:path";
import { parseArgs, stripVTControlCharacters } from "node:util";
import type { VideoNoteFormat } from "./core/format.js";
import { organizeVideoNotes, transcriptCandidates } from "./core/pipeline.js";
import type { OrganizeProgress } from "./core/types.js";
import type { OrganizeVisionMode } from "./core/vision.js";

const help = `用法：video-note organize <video> [选项]

  --transcript <path>        SRT、VTT 或 Whisper JSON；默认查找视频同名字幕
  --courseware <path>        PPTX 课件（可选）
  --vision-mode <mode>       auto | describe | transcript（默认 auto）
  --out <path>               输出路径（默认与视频同级的 <video-stem>.notes.md）
  --format <format>          callout | tau（默认 callout）
  --keep-drafts              将各段草稿保存在输出同级的 .drafts/ 下
  --ffmpeg-path <path>       FFmpeg 可执行文件路径或 PATH 中的命令名
  -h, --help                 显示帮助

从当前目录读取 .env；已设置的环境变量优先。配置模板见 .env.example。`;

class UsageError extends Error {}

function choice<T extends string>(value: string, allowed: readonly T[], flag: string): T {
  const selected = allowed.find(option => option === value);
  if (!selected) throw new UsageError(`${flag} 只接受 ${allowed.join(" / ")}。`);
  return selected;
}

function parseCommand(args: string[]) {
  let parsed: ReturnType<typeof parseArgs<{
    options: typeof cliOptions;
    allowPositionals: true;
  }>>;
  try {
    parsed = parseArgs({ args, options: cliOptions, allowPositionals: true });
  } catch {
    throw new UsageError("参数无效：请检查选项名称和选项值。");
  }
  const { values, positionals } = parsed;
  if (values.help || !args.length) return;
  if (positionals.length !== 2 || positionals[0] !== "organize" || !positionals[1].trim()) {
    throw new UsageError("需要子命令 organize 和一个本地视频路径。");
  }
  for (const flag of ["transcript", "courseware", "out", "ffmpeg-path"] as const) {
    if (values[flag] != null && !values[flag].trim()) throw new UsageError(`--${flag} 不能为空。`);
  }
  const videoPath = resolve(positionals[1]);
  return {
    videoPath,
    transcriptPath: values.transcript ? resolve(values.transcript) : undefined,
    coursewarePath: values.courseware ? resolve(values.courseware) : undefined,
    visionMode: choice<OrganizeVisionMode>(values["vision-mode"] ?? "auto", ["auto", "describe", "transcript"], "--vision-mode"),
    format: choice<VideoNoteFormat>(values.format ?? "callout", ["callout", "tau"], "--format"),
    ffmpegPath: values["ffmpeg-path"],
    keepDrafts: values["keep-drafts"],
    out: resolve(values.out ?? join(dirname(videoPath), `${basename(videoPath, extname(videoPath))}.notes.md`)),
  };
}

const cliOptions = {
  help: { type: "boolean", short: "h" },
  transcript: { type: "string" },
  courseware: { type: "string" },
  "vision-mode": { type: "string" },
  out: { type: "string" },
  format: { type: "string" },
  "keep-drafts": { type: "boolean" },
  "ffmpeg-path": { type: "string" },
} as const;

function modelConfig() {
  try {
    process.loadEnvFile();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw new Error("无法读取当前目录的 .env。");
  }
  const env = (name: string) => process.env[name]?.trim() || undefined;
  const organizer = {
    baseUrl: env("ORGANIZER_BASE_URL") ?? "",
    apiKey: env("ORGANIZER_API_KEY"),
    model: env("ORGANIZER_MODEL") ?? "",
    input: env("ORGANIZER_SUPPORTS_IMAGES")?.toLowerCase() === "true" ? ["image"] as const : undefined,
  };
  const visionBaseUrl = env("VISION_BASE_URL");
  const visionModel = env("VISION_MODEL");
  const vision = visionModel ? {
    baseUrl: visionBaseUrl ?? organizer.baseUrl,
    apiKey: env("VISION_API_KEY") ?? (visionBaseUrl ? undefined : organizer.apiKey),
    model: visionModel,
    input: ["image"] as const,
  } : undefined;
  return { organizer, vision };
}

function assertSeparateOutput(command: NonNullable<ReturnType<typeof parseCommand>>) {
  const { out, videoPath, transcriptPath, coursewarePath } = command;
  const inputs = [videoPath, ...(transcriptPath ? [transcriptPath] : transcriptCandidates(videoPath))];
  if (coursewarePath) inputs.push(coursewarePath);
  if (inputs.some(input => input === out || (process.platform === "win32" && input.toLowerCase() === out.toLowerCase()))) {
    throw new UsageError("输出路径不能覆盖输入文件。");
  }
}

async function writeOutput(out: string, markdown: string, signal: AbortSignal) {
  signal.throwIfAborted();
  await mkdir(dirname(out), { recursive: true });
  const staging = await mkdtemp(join(dirname(out), ".video-note-"));
  try {
    const temp = join(staging, "note.md");
    await writeFile(temp, `${markdown}\n`, { mode: 0o600, signal });
    signal.throwIfAborted();
    await rename(temp, out);
  } finally {
    await rm(staging, { recursive: true, force: true, maxRetries: 3 });
  }
}

function safeTerminalText(text: string): string {
  return stripVTControlCharacters(text).replace(/[\x00-\x08\x0B-\x1F\x7F-\x9F]/g, "");
}

function progressReporter() {
  let previewing = false;
  let lineEnded = true;
  function finishPreview() {
    if (previewing && !lineEnded) process.stderr.write("\n");
    previewing = false;
  }
  function report(progress: OrganizeProgress) {
    if ("delta" in progress && progress.delta) {
      if (!process.stderr.isTTY) return;
      const delta = safeTerminalText(progress.delta);
      process.stderr.write(delta);
      previewing = true;
      lineEnded = delta.endsWith("\n");
      return;
    }
    finishPreview();
    const labels = {
      preparing: "读取课件",
      caching: "缓存课件索引",
      sampling: "抽取视频帧",
      analyzing: "分析画面",
      writing: "写作",
      merging: "归并草稿",
    };
    const count = "done" in progress ? ` ${progress.done}/${progress.total}`
      : progress.phase === "caching" ? ` ${progress.total} 页（仅本次运行）` : "";
    console.error(`[${labels[progress.phase]}]${count}`);
  }
  return { report, finishPreview };
}

function diagnostic(error: unknown): string {
  let message = error instanceof Error ? error.message : "执行失败。";
  const keys = [process.env.ORGANIZER_API_KEY, process.env.VISION_API_KEY]
    .flatMap(key => key?.trim() ? [key.trim()] : [])
    .sort((left, right) => right.length - left.length);
  for (const key of keys) message = message.split(key).join("[已隐藏]");
  return safeTerminalText(message);
}

export async function main(args: string[]): Promise<number> {
  const controller = new AbortController();
  const { signal } = controller;
  const cancel = () => controller.abort();
  const { report, finishPreview } = progressReporter();
  let draftDir: string | undefined;
  process.on("SIGINT", cancel);
  try {
    const command = parseCommand(args);
    if (!command) {
      console.log(help);
      return 0;
    }
    assertSeparateOutput(command);
    const { out, keepDrafts, ...options } = command;
    const note = await organizeVideoNotes({
      ...options,
      ...modelConfig(),
      signal,
      onProgress: report,
      onNotice: ({ message }) => console.error(`[提示] ${message}`),
      onDraft: keepDrafts ? async ({ index, total, markdown }) => {
        if (!draftDir) {
          const parent = join(dirname(out), ".drafts");
          await mkdir(parent, { recursive: true, mode: 0o700 });
          draftDir = await mkdtemp(join(parent, "video-note-"));
        }
        const digits = Math.max(2, String(total).length);
        const name = `${String(index + 1).padStart(digits, "0")}.md`;
        await writeFile(join(draftDir, name), `${markdown}\n`, { flag: "wx", mode: 0o600 });
      } : undefined,
    });
    await writeOutput(out, note, signal);
    finishPreview();
    console.log(`已保存笔记：${safeTerminalText(out)}`);
    return 0;
  } catch (error) {
    finishPreview();
    if (signal.aborted) {
      console.error("操作已取消。");
      return 130;
    }
    console.error(`${diagnostic(error)}${error instanceof UsageError ? " 请运行 video-note --help。" : ""}`);
    return error instanceof UsageError ? 2 : 1;
  } finally {
    if (draftDir) console.error(`已保留草稿：${safeTerminalText(draftDir)}`);
    process.off("SIGINT", cancel);
  }
}
