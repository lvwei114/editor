import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { stripVTControlCharacters } from "node:util";

function redactDiagnostic(stderr: string): string {
  return stripVTControlCharacters(stderr)
    .replace(/\b[a-z][\w+.-]*:\/\/[^\s"'<>]+/gi, "[url]")
    .replace(/(?:[A-Za-z]:[\\/]|\\\\|\/|\.{1,2}\\)[^\r\n"'<>]*/g, "[path]")
    .replace(/(["'])[^\r\n]*?(?:\1|(?=\r?$))/gm, "[redacted]")
    .replace(/\b(?:proxy-)?authorization\b\s*[:=]?\s*(?:(?:bearer|basic)\s+)?\S+/gi, "[credential]")
    .replace(/\b(?:bearer|api[ _-]?key|(?:access[ _-]?)?token|password|secret|credentials?)\b\s*[:=]?\s*\S+/gi, "[credential]")
    .replace(/\b(?:(?:sk-|hf_)[\w-]+|[A-Za-z0-9_-]{40,})\b/g, "[redacted]")
    .trim()
    .slice(0, 500);
}

export class MediaNoStreamsError extends Error {
  constructor() {
    super("媒体输出没有可用的流。");
  }
}

export function isMediaLaunchFailure(error: unknown): error is Error & { code: "ENOENT" | "EACCES" | "EPERM" } {
  return error instanceof Error && "code" in error &&
    (error.code === "ENOENT" || error.code === "EACCES" || error.code === "EPERM");
}

function safeLaunchError(error: unknown): Error {
  return Object.assign(new Error("无法启动媒体进程。"), {
    code: isMediaLaunchFailure(error) ? error.code : undefined,
  });
}

export function runMediaProcess(binary: string, args: string[], cwd: string, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(binary, args, { cwd, windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
    } catch (error) {
      reject(safeLaunchError(error));
      return;
    }
    let log = "";
    let failure: Error | undefined;
    const cancel = () => child.kill("SIGKILL");
    signal.addEventListener("abort", cancel, { once: true });
    child.stderr.setEncoding("utf8").on("data", chunk => {
      log = (log + String(chunk)).slice(-65536);
    });
    child.on("error", error => { failure = safeLaunchError(error); });
    // The child can still have files open after an abort or exit event.
    child.on("close", code => {
      signal.removeEventListener("abort", cancel);
      if (signal.aborted) reject(signal.reason);
      else if (failure) reject(failure);
      else if (code !== 0) {
        // FFmpeg 的输出器前缀包含斜杠，路径脱敏会遮掉同一行的无流标记。
        const noStreams = /^(?:\[out#\d+\/[^\]\r\n]+\][ \t]*)?Output file does not contain any stream[ \t]*\r?$/im.test(log);
        reject(noStreams ? new MediaNoStreamsError() : new Error(redactDiagnostic(log) || `媒体进程退出：${code ?? "信号终止"}`));
      } else resolve();
    });
    if (signal.aborted) cancel();
  });
}

export function resolveExecutable(command: string) {
  return /[\\/]/.test(command) ? resolve(command) : command;
}

export async function runFfmpeg(args: string[], cwd: string, signal: AbortSignal, ffmpegPath?: string) {
  const binary = resolveExecutable(ffmpegPath?.trim() || process.env.FFMPEG_PATH?.trim() || "ffmpeg");
  try {
    await runMediaProcess(binary, args, cwd, signal);
  } catch (error) {
    signal.throwIfAborted();
    if (isMediaLaunchFailure(error)) throw new Error("无法启动 FFmpeg。请安装后加入 PATH 或设置 FFMPEG_PATH。");
    throw error;
  }
}
