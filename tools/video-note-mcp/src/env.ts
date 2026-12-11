import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { access, stat } from "node:fs/promises";
import { delimiter, extname, resolve } from "node:path";
import { isReadableModelFile } from "./core/asr.js";

const ffmpegHint = "请从 https://ffmpeg.org/download.html 安装 FFmpeg，并加入 PATH 或将 FFMPEG_PATH 设为可执行文件路径。";
const whisperHint = "请从 https://github.com/ggml-org/whisper.cpp/releases 下载 whisper-cli，并加入 PATH 或将 ASR_WHISPER_PATH 设为可执行文件路径。";
const modelHint = "请从 https://huggingface.co/ggerganov/whisper.cpp 下载多语言模型（如 ggml-base.bin），然后将 ASR_WHISPER_MODEL_PATH 设为该文件路径。";

async function findExecutable(command: string, path: string): Promise<string | undefined> {
  const candidates = /[\\/]/.test(command)
    ? [resolve(command)]
    : path.split(delimiter).map(dir => dir.trim().replace(/^"(.*)"$/, "$1")).filter(Boolean)
      .map(dir => resolve(dir, command));
  for (const candidate of candidates) {
    const suffixes = process.platform === "win32" && !extname(candidate) ? [".exe", ".com"] : [""];
    for (const suffix of suffixes) {
      const file = candidate + suffix;
      try {
        if (!(await stat(file)).isFile()) continue;
        await access(file, constants.X_OK);
        return file;
      } catch {
        // PATH 中可能有已移除或不可访问的目录，继续检查后续条目。
      }
    }
  }
}

async function probe(binary: string | undefined, flag: string): Promise<string | undefined> {
  if (!binary) return;
  try {
    return await new Promise<string>((resolve, reject) => {
      execFile(binary, [flag], { windowsHide: true, timeout: 3000, maxBuffer: 256 * 1024 }, (error, stdout) => {
        if (error) reject(error);
        else resolve(stdout);
      });
    });
  } catch {
    return undefined;
  }
}

type Availability = { available: true; path: string; version?: string } | { available: false; hint: string };

export interface EnvironmentReport {
  ffmpeg: Availability;
  transcriber: Availability;
  model: Availability;
  capabilities: { canSampleFrames: boolean; canTranscribe: boolean; canParseCourseware: true };
}

export async function checkEnvironment(env: NodeJS.ProcessEnv = process.env): Promise<EnvironmentReport> {
  const path = env.PATH ?? env.Path ?? "";
  const modelPath = env.ASR_WHISPER_MODEL_PATH?.trim();
  const [ffmpegPath, whisperPath, modelAvailable] = await Promise.all([
    findExecutable(env.FFMPEG_PATH?.trim() || "ffmpeg", path),
    findExecutable(env.ASR_WHISPER_PATH?.trim() || "whisper-cli", path),
    modelPath ? isReadableModelFile(resolve(modelPath)) : false,
  ]);
  const [ffmpegVersion, whisperHelp] = await Promise.all([probe(ffmpegPath, "-version"), probe(whisperPath, "--help")]);
  const ffmpeg: Availability = ffmpegPath && ffmpegVersion?.startsWith("ffmpeg version ")
    ? { available: true, path: ffmpegPath, version: /^ffmpeg version (?:n)?(\d+(?:\.\d+)*)\b/.exec(ffmpegVersion)?.[1] }
    : { available: false, hint: ffmpegHint };
  const transcriber: Availability = whisperPath && whisperHelp !== undefined
    ? { available: true, path: whisperPath }
    : { available: false, hint: whisperHint };
  const model: Availability = modelPath && modelAvailable
    ? { available: true, path: resolve(modelPath) }
    : { available: false, hint: modelHint };
  return {
    ffmpeg, transcriber, model,
    capabilities: {
      canSampleFrames: ffmpeg.available,
      canTranscribe: ffmpeg.available && transcriber.available && model.available,
      canParseCourseware: true,
    },
  };
}
