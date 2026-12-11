import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { resolveExecutable, runFfmpeg, runMediaProcess } from "./media-process.js";
import { parseTranscript } from "./transcript.js";
import type { TranscriptSegment } from "./types.js";

export type AsrConfig =
  | { backend: "openai"; baseUrl: string; apiKey?: string; model?: string; language?: string }
  | { backend: "whisper-cli"; binary?: string; modelPath: string; language?: string };

const cloudChunkSeconds = 600;
const uploadLimitBytes = 25_000_000;

function transcriptionEndpoint(baseUrl: string) {
  try {
    const url = new URL(baseUrl);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.hash) throw new Error();
    const path = url.pathname.replace(/\/+$/, "");
    url.pathname = path.endsWith("/audio/transcriptions") ? path : `${path}/audio/transcriptions`;
    return url;
  } catch {
    throw new Error("ASR_BASE_URL 无效：请使用不含账号信息的 HTTP(S) API 地址。");
  }
}

async function uploadChunk(
  file: string,
  endpoint: URL,
  config: Extract<AsrConfig, { backend: "openai" }>,
  signal: AbortSignal,
) {
  if ((await stat(file)).size > uploadLimitBytes) throw new Error("待转录音频块超过 25 MB。");
  const bytes = await readFile(file, { signal });
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(bytes)], { type: "audio/wav" }), "audio.wav");
  form.append("model", config.model?.trim() || "whisper-1");
  form.append("response_format", "verbose_json");
  form.append("timestamp_granularities[]", "segment");
  if (config.language) form.append("language", config.language);
  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      redirect: "error",
      headers: config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : undefined,
      body: form,
      signal,
    });
  } catch {
    signal.throwIfAborted();
    throw new Error("无法连接 ASR 服务，请检查网络和 ASR_BASE_URL（不应重定向）。");
  }
  if (!response.ok) {
    // Some gateways include authorization data in the error body.
    await response.body?.cancel().catch(() => undefined);
    signal.throwIfAborted();
    throw new Error(`ASR 请求失败（HTTP ${response.status}）。请检查模型、权限和接口配置。`);
  }
  try {
    const json = await response.text();
    signal.throwIfAborted();
    return parseTranscript(json, "transcript.json");
  } catch {
    signal.throwIfAborted();
    throw new Error("ASR 响应无有效字幕结构。请使用支持 verbose_json 和片段时间戳的模型。");
  }
}

async function transcribeChunks(
  directory: string,
  endpoint: URL,
  config: Extract<AsrConfig, { backend: "openai" }>,
  signal: AbortSignal,
) {
  const list = await readFile(join(directory, "segments.csv"), { encoding: "utf8", signal });
  const segments: TranscriptSegment[] = [];
  for (const line of list.trim().split(/\r?\n/)) {
    signal.throwIfAborted();
    const [file, start] = line.split(",");
    const offset = start?.trim() ? Math.round(Number(start) * 1000) : NaN;
    if (!/^audio-\d+\.wav$/.test(file) || !Number.isSafeInteger(offset) || offset < 0) {
      throw new Error("FFmpeg 没有返回有效的音频分段索引。");
    }
    const chunk = await uploadChunk(join(directory, file), endpoint, config, signal);
    for (const { startMs, endMs, text } of chunk) {
      segments.push({ startMs: startMs + offset, endMs: endMs + offset, text });
    }
  }
  return segments;
}

async function transcribeLocally(
  config: Extract<AsrConfig, { backend: "whisper-cli" }>,
  modelPath: string,
  directory: string,
  signal: AbortSignal,
) {
  try {
    await runMediaProcess(resolveExecutable(config.binary?.trim() || "whisper-cli"), [
      "-m", modelPath, "-f", "audio.wav", "-l", config.language || "auto", "-osrt", "-of", "transcript",
    ], directory, signal);
  } catch (error) {
    signal.throwIfAborted();
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "EACCES" || code === "EPERM") {
      throw new Error("无法启动 whisper-cli，请安装后加入 PATH 或设置 ASR_WHISPER_PATH。");
    }
    throw new Error("whisper-cli 转录失败，请检查模型文件与本地运行环境。");
  }
  try {
    return parseTranscript(await readFile(join(directory, "transcript.srt"), { encoding: "utf8", signal }), "transcript.srt");
  } catch {
    signal.throwIfAborted();
    throw new Error("无法读取 whisper-cli 转录的字幕。");
  }
}

export function createTranscriber(config: AsrConfig) {
  const endpoint = config.backend === "openai" ? transcriptionEndpoint(config.baseUrl) : undefined;
  const modelPath = config.backend === "whisper-cli" && config.modelPath.trim() ? resolve(config.modelPath) : undefined;
  if (config.backend === "whisper-cli" && !modelPath) throw new Error("请设置 ASR_WHISPER_MODEL_PATH 指向本地模型文件。");

  return async (videoPath: string, signal: AbortSignal, ffmpegPath?: string): Promise<TranscriptSegment[]> => {
    signal.throwIfAborted();
    if (modelPath && !(await stat(modelPath).catch(() => undefined))?.isFile()) {
      throw new Error("无法读取 ASR_WHISPER_MODEL_PATH 指定的模型文件。");
    }
    const directory = await mkdtemp(join(tmpdir(), "video-note-asr-"));
    try {
      await runFfmpeg([
        "-nostdin", "-hide_banner", "-loglevel", "error", "-protocol_whitelist", "file",
        "-i", resolve(videoPath), "-map", "0:a:0", "-vn", "-sn", "-dn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le",
        ...(endpoint ? [
          "-f", "segment", "-segment_time", String(cloudChunkSeconds), "-segment_list", "segments.csv",
          "-segment_list_type", "csv", "-reset_timestamps", "1", "audio-%05d.wav",
        ] : ["audio.wav"]),
      ], directory, signal, ffmpegPath);
      signal.throwIfAborted();
      return config.backend === "openai"
        ? await transcribeChunks(directory, endpoint!, config, signal)
        : await transcribeLocally(config, modelPath!, directory, signal);
    } finally {
      await rm(directory, { recursive: true, force: true, maxRetries: 3 });
    }
  };
}
