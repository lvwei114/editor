import { constants } from "node:fs";
import { access, mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { isMediaLaunchFailure, resolveExecutable, runFfmpeg, runMediaProcess } from "./media-process.js";
import { parseTranscript } from "./transcript.js";
import type { TranscriptSegment } from "./types.js";

export type AsrConfig = { binary?: string; modelPath: string; language?: string };

export async function isReadableModelFile(path: string): Promise<boolean> {
  try {
    if (!(await stat(path)).isFile()) return false;
    await access(path, constants.R_OK);
    return true;
  } catch {
    return false;
  }
}

export function createTranscriber(config: AsrConfig) {
  const model = config.modelPath.trim();
  if (!model) throw new Error("请设置 ASR_WHISPER_MODEL_PATH 指向本地模型文件。");
  const modelPath = resolve(model);
  const binary = resolveExecutable(config.binary?.trim() || "whisper-cli");
  const language = config.language?.trim() || "auto";
  const maxLen = ["auto", "zh", "ja", "ko"].includes(language) ? "50" : "100";

  return async (videoPath: string, signal: AbortSignal, ffmpegPath?: string): Promise<TranscriptSegment[]> => {
    signal.throwIfAborted();
    if (!(await isReadableModelFile(modelPath))) throw new Error("无法读取 ASR_WHISPER_MODEL_PATH 指定的模型文件。");
    signal.throwIfAborted();
    const directory = await mkdtemp(join(tmpdir(), "video-note-asr-"));
    try {
      await runFfmpeg([
        "-nostdin", "-hide_banner", "-loglevel", "error", "-protocol_whitelist", "file",
        "-i", resolve(videoPath), "-map", "0:a:0", "-vn", "-sn", "-dn", "-ac", "1", "-ar", "16000",
        "-c:a", "pcm_s16le", "audio.wav",
      ], directory, signal, ffmpegPath);
      await runMediaProcess(binary, [
        "-m", modelPath, "-f", "audio.wav", "-l", language, "--max-len", maxLen, "-osrt", "-of", "transcript",
      ], directory, signal).catch(error => {
        signal.throwIfAborted();
        if (isMediaLaunchFailure(error)) throw new Error("无法启动 whisper-cli，请将它加入 PATH 或设置 ASR_WHISPER_PATH。");
        throw new Error("whisper-cli 转录失败，请检查本地模型与运行环境。");
      });
      const srt = await readFile(join(directory, "transcript.srt"), { encoding: "utf8", signal }).catch(() => {
        signal.throwIfAborted();
        throw new Error("无法读取 whisper-cli 转录的字幕。");
      });
      return parseTranscript(srt, "transcript.srt");
    } finally {
      await rm(directory, { recursive: true, force: true, maxRetries: 3 });
    }
  };
}
