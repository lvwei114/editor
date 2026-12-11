import { spawn } from "node:child_process";
import { resolve } from "node:path";

export function runMediaProcess(
  binary: string,
  args: string[],
  cwd: string,
  signal: AbortSignal
): Promise<void> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const child = spawn(binary, args, {
      cwd,
      windowsHide: true,
      stdio: ["ignore", "ignore", "pipe"],
    });
    let log = "";
    let failure: Error | undefined;
    const cancel = () => child.kill("SIGKILL");
    signal.addEventListener("abort", cancel, { once: true });
    child.stderr.setEncoding("utf8").on("data", chunk => {
      log = (log + String(chunk)).slice(-65536);
    });
    child.on("error", error => {
      failure = error;
    });
    // The child can still have files open after an abort or exit event.
    child.on("close", code => {
      signal.removeEventListener("abort", cancel);
      if (signal.aborted) reject(signal.reason);
      else if (failure) reject(failure);
      else if (code !== 0) reject(new Error(log.trim() || `媒体进程退出：${code}`));
      else resolve();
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
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "EACCES" || code === "EPERM") {
      throw new Error("无法启动 FFmpeg。请安装 FFmpeg 并加入 PATH，或通过 --ffmpeg-path / FFMPEG_PATH 指定可执行文件。");
    }
    throw error;
  }
}
