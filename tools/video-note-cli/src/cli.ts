import { mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { parseArgs, stripVTControlCharacters } from "node:util";
import { discoverJobs, notesPath, runBatch, type VideoJob } from "./batch.js";
import type { AsrConfig } from "./core/asr.js";
import type { VideoNoteFormat } from "./core/format.js";
import { organizeVideoNotes, transcriptCandidates } from "./core/pipeline.js";
import type { OrganizeProgress } from "./core/types.js";
import type { OrganizeVisionMode } from "./core/vision.js";

const help = `用法：video-note organize <video> [选项]
      video-note batch <dir> [选项]

  --transcript <path>        organize：SRT、VTT 或 Whisper JSON；默认查找同名字幕
  --courseware <path>        organize：PPTX 或 PDF 课件（可选）
  --vision-mode <mode>       auto | describe | transcript（默认 auto）
  --out <path>               organize：输出路径（默认 <video-stem>.notes.md）
  --concurrency <n>          batch：最多同时处理几项（1–8，默认 2）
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
  const [subcommand, input] = positionals;
  if (positionals.length !== 2 || (subcommand !== "organize" && subcommand !== "batch") || !input.trim()) {
    throw new UsageError("需要 organize <video> 或 batch <dir>。");
  }
  const common = {
    visionMode: choice<OrganizeVisionMode>(values["vision-mode"] ?? "auto", ["auto", "describe", "transcript"], "--vision-mode"),
    format: choice<VideoNoteFormat>(values.format ?? "callout", ["callout", "tau"], "--format"),
    ffmpegPath: values["ffmpeg-path"],
    keepDrafts: values["keep-drafts"],
  };
  if (common.ffmpegPath != null && !common.ffmpegPath.trim()) throw new UsageError("--ffmpeg-path 不能为空。");
  if (subcommand === "batch") {
    if (values.transcript != null || values.courseware != null || values.out != null) {
      throw new UsageError("batch 自动匹配同名输入并写入同级笔记，不接受 --transcript、--courseware 或 --out。");
    }
    const concurrency = values.concurrency ?? "2";
    if (!/^[1-8]$/.test(concurrency)) throw new UsageError("--concurrency 必须是 1–8 的整数。");
    return { subcommand, directory: resolve(input), concurrency: Number(concurrency), common } as const;
  }
  if (values.concurrency != null) throw new UsageError("--concurrency 仅适用于 batch。");
  for (const flag of ["transcript", "courseware", "out"] as const) {
    if (values[flag] != null && !values[flag].trim()) throw new UsageError(`--${flag} 不能为空。`);
  }
  const videoPath = resolve(input);
  const job: VideoJob = {
    videoPath,
    transcriptPath: values.transcript ? resolve(values.transcript) : undefined,
    coursewarePath: values.courseware ? resolve(values.courseware) : undefined,
    out: values.out ? resolve(values.out) : notesPath(videoPath),
  };
  return { subcommand, job, common } as const;
}

const cliOptions = {
  help: { type: "boolean", short: "h" },
  transcript: { type: "string" },
  courseware: { type: "string" },
  "vision-mode": { type: "string" },
  out: { type: "string" },
  concurrency: { type: "string" },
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
  const backend = env("ASR_BACKEND");
  const language = env("ASR_LANGUAGE");
  let asr: AsrConfig | undefined;
  if (backend === "openai") {
    asr = { backend, baseUrl: env("ASR_BASE_URL") ?? "", model: env("ASR_MODEL"), apiKey: env("ASR_API_KEY"), language };
  } else if (backend === "whisper-cli") {
    asr = { backend, binary: env("ASR_WHISPER_PATH"), modelPath: env("ASR_WHISPER_MODEL_PATH") ?? "", language };
  } else if (backend) {
    throw new UsageError("ASR_BACKEND 只接受 openai / whisper-cli，也可以留空关闭自动转录。");
  }
  return { organizer, vision, asr };
}

function assertSeparateOutput({ out, videoPath, transcriptPath, coursewarePath }: VideoJob) {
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
  // eslint-disable-next-line no-control-regex -- 清除残余控制字符，防止文件名或模型输出干扰终端显示。
  return stripVTControlCharacters(text).replace(/[\x00-\x08\x0B-\x1F\x7F-\x9F]/g, "");
}

function progressReporter(label: string, stream: boolean) {
  let previewing = false;
  let lineEnded = true;
  function finishPreview() {
    if (previewing && !lineEnded) process.stderr.write("\n");
    previewing = false;
  }
  function report(progress: OrganizeProgress) {
    if ("delta" in progress && progress.delta) {
      if (!stream || !process.stderr.isTTY) return;
      const delta = safeTerminalText(progress.delta);
      process.stderr.write(delta);
      previewing = true;
      lineEnded = delta.endsWith("\n");
      return;
    }
    finishPreview();
    const labels = {
      transcribing: "音频转录",
      preparing: "读取课件",
      caching: "缓存课件索引",
      sampling: "抽取视频帧",
      analyzing: "分析画面",
      writing: "写作",
      merging: "归并草稿",
    };
    const count = "done" in progress ? ` ${progress.done}/${progress.total}`
      : progress.phase === "caching" ? ` ${progress.total} 页（仅本次运行）` : "";
    console.error(`${label}[${labels[progress.phase]}]${count}`);
  }
  return { report, finishPreview };
}

function diagnostic(error: unknown): string {
  let message = error instanceof Error ? error.message : "执行失败。";
  const keys = [process.env.ORGANIZER_API_KEY, process.env.VISION_API_KEY, process.env.ASR_API_KEY]
    .flatMap(key => key?.trim() ? [key.trim()] : [])
    .sort((left, right) => right.length - left.length);
  for (const key of keys) message = message.split(key).join("[已隐藏]");
  return safeTerminalText(message);
}

type Command = NonNullable<ReturnType<typeof parseCommand>>;

async function runJob(
  job: VideoJob,
  common: Command["common"],
  models: ReturnType<typeof modelConfig>,
  signal: AbortSignal,
  label: string,
) {
  assertSeparateOutput(job);
  const { report, finishPreview } = progressReporter(label, !label);
  const { out, ...inputs } = job;
  const { keepDrafts, ...options } = common;
  let draftDir: string | undefined;
  try {
    const note = await organizeVideoNotes({
      ...inputs,
      ...options,
      ...models,
      signal,
      onProgress: report,
      onNotice: ({ message }) => console.error(`${label}[提示] ${diagnostic(new Error(message))}`),
      onDraft: keepDrafts ? async ({ index, total, markdown }) => {
        if (!draftDir) {
          const parent = join(dirname(out), ".drafts");
          await mkdir(parent, { recursive: true, mode: 0o700 });
          draftDir = await mkdtemp(join(parent, "video-note-"));
        }
        const digits = Math.max(2, String(total).length);
        const name = `${String(index + 1).padStart(digits, "0")}.md`;
        await writeFile(join(draftDir, name), `${markdown}\n`, { flag: "wx", mode: 0o600, signal });
      } : undefined,
    });
    await writeOutput(out, note, signal);
  } finally {
    finishPreview();
    if (draftDir) console.error(`${label}已保留草稿：${safeTerminalText(draftDir)}`);
  }
}

export async function main(args: string[]): Promise<number> {
  const controller = new AbortController();
  const { signal } = controller;
  const cancel = () => controller.abort();
  process.on("SIGINT", cancel);
  try {
    const command = parseCommand(args);
    if (!command) {
      console.log(help);
      return 0;
    }
    const models = modelConfig();
    if (command.subcommand === "organize") {
      await runJob(command.job, command.common, models, signal, "");
      console.log(`已保存笔记：${safeTerminalText(command.job.out)}`);
      return 0;
    }
    const jobs = await discoverJobs(command.directory, signal);
    if (!jobs.length) throw new UsageError("目录中没有支持的视频文件。");
    const results = await runBatch(jobs, command.concurrency, signal, job => {
      const label = `[${safeTerminalText(basename(job.videoPath))}] `;
      return runJob(job, command.common, models, signal, label);
    });
    const success = results.filter(result => result.ok).length;
    console.log(`批处理完成：成功 ${success}，失败 ${results.length - success}。`);
    for (const result of results) {
      const file = safeTerminalText(basename(result.job.videoPath));
      if (result.ok) console.log(`成功  ${file} → ${safeTerminalText(result.job.out)}`);
      else console.error(`失败  ${file}：${diagnostic(result.error)}`);
    }
    return success === results.length ? 0 : 1;
  } catch (error) {
    if (signal.aborted) {
      console.error("操作已取消。");
      return 130;
    }
    console.error(`${diagnostic(error)}${error instanceof UsageError ? " 请运行 video-note --help。" : ""}`);
    return error instanceof UsageError ? 2 : 1;
  } finally {
    process.off("SIGINT", cancel);
  }
}
