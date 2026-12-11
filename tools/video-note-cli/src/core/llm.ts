import type { ModelEndpointConfig } from "./types.js";

export type ChatContent =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };

export interface ChatCompletionRequest {
  system: string;
  content: readonly ChatContent[];
  signal: AbortSignal;
  onDelta?: (text: string) => void;
}

type LlmErrorCode = "configuration" | "network" | "http" | "incomplete";

export class LlmError extends Error {
  constructor(readonly code: LlmErrorCode, message: string, readonly status?: number) {
    super(message);
    this.name = "LlmError";
  }
}

function chatEndpoint(baseUrl: string): URL {
  try {
    const url = new URL(baseUrl);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.hash) {
      throw new Error();
    }
    const path = url.pathname.replace(/\/+$/, "");
    url.pathname = path.endsWith("/chat/completions") ? path : `${path}/chat/completions`;
    return url;
  } catch {
    throw new LlmError("configuration", "模型 Base URL 无效：请使用不含账号信息的 HTTP(S) API 地址。");
  }
}

async function* readEvents(body: ReadableStream<Uint8Array>, signal: AbortSignal) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let data: string[] = [];
  try {
    for (;;) {
      signal.throwIfAborted();
      const { value, done } = await reader.read().catch(() => {
        signal.throwIfAborted();
        throw new LlmError("network", "读取模型响应流时连接中断，请检查网络后重试。");
      });
      signal.throwIfAborted();
      buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
      // A CRLF pair can straddle two transport chunks.
      const pendingCr = !done && buffer.endsWith("\r") ? "\r" : "";
      const lines = (pendingCr ? buffer.slice(0, -1) : buffer).split(/\r\n|[\r\n]/);
      buffer = (lines.pop() ?? "") + pendingCr;
      for (const line of lines) {
        if (!line && data.length) {
          yield data.join("\n");
          data = [];
        } else if (line.startsWith("data:")) {
          data.push(line.slice(5).replace(/^ /, ""));
        }
      }
      if (done) return;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readChoice(event: string) {
  let payload: unknown;
  try {
    payload = JSON.parse(event);
  } catch {
    throw new LlmError("incomplete", "模型返回了无效的流式数据。");
  }
  if (!isRecord(payload) || payload.error != null) {
    throw new LlmError("incomplete", "模型返回流式错误，请检查网关或模型配置。");
  }
  // Usage-only events legitimately contain no choices.
  if (!Array.isArray(payload.choices)) return;
  const choices: unknown[] = payload.choices;
  return choices.find(choice => isRecord(choice) && (choice.index ?? 0) === 0);
}

function httpError(status: number): LlmError {
  const hint = status === 401 || status === 403
    ? "请检查 API 密钥和访问权限。"
    : status === 404
      ? "请检查 Base URL 和模型名称。"
      : status === 429
        ? "请求过多或额度不足，请检查配额后重试。"
        : "请检查模型配置和网关状态。";
  return new LlmError("http", `模型请求失败（HTTP ${status}）。${hint}`, status);
}

export function createChatCompletion(config: ModelEndpointConfig) {
  if (!config.model.trim()) throw new LlmError("configuration", "未配置模型名称。");
  const url = chatEndpoint(config.baseUrl);
  const model = config.model;
  const apiKey = config.apiKey;

  return async ({ system, content, signal, onDelta }: ChatCompletionRequest): Promise<string> => {
    signal.throwIfAborted();
    let response: Response;
    try {
      response = await fetch(url, {
        method: "POST",
        redirect: "error",
        headers: {
          Accept: "text/event-stream",
          "Content-Type": "application/json",
          ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
        },
        body: JSON.stringify({
          model,
          stream: true,
          messages: [{ role: "system", content: system }, { role: "user", content }],
        }),
        signal,
      });
    } catch {
      signal.throwIfAborted();
      throw new LlmError("network", "无法连接模型服务，请检查网络及 Base URL（不应重定向）。");
    }
    if (!response.ok) {
      // Gateways sometimes echo authorization data in their error bodies.
      await response.body?.cancel().catch(() => undefined);
      signal.throwIfAborted();
      throw httpError(response.status);
    }
    if (!response.body) throw new LlmError("incomplete", "模型未返回响应流。");

    const parts: string[] = [];
    let finished = false;
    for await (const event of readEvents(response.body, signal)) {
      signal.throwIfAborted();
      if (event.trim() === "[DONE]") {
        finished = true;
        break;
      }
      const choice = readChoice(event);
      if (!isRecord(choice)) continue;
      const delta = isRecord(choice.delta) ? choice.delta.content : undefined;
      if (typeof delta === "string" && delta) {
        parts.push(delta);
        onDelta?.(delta);
      }
      if (choice.finish_reason === "stop") {
        finished = true;
        break;
      }
      if (choice.finish_reason != null) {
        throw new LlmError("incomplete", "模型提前停止，未产出完整笔记（请检查输出限制）。");
      }
    }
    signal.throwIfAborted();
    const text = parts.join("").trim();
    if (!finished || !text) throw new LlmError("incomplete", "模型流未正常完成或没有返回正文。");
    return text;
  };
}
