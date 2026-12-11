import { afterEach, expect, it, vi } from "vitest";
import { createChatCompletion } from "../src/core/llm.js";

const apiKey = "fixture-only-token";
const complete = createChatCompletion({ baseUrl: "https://example.test/v1/", model: "fixture", apiKey });
const textPart = { type: "text", text: "Explain this diagram." } as const;
const imagePart = { type: "image_url", image_url: { url: "data:image/jpeg;base64,AA==" } } as const;
const request = () => ({
  system: "Use only the supplied material",
  content: [textPart, imagePart],
  signal: new AbortController().signal,
});

afterEach(() => vi.unstubAllGlobals());

it("跨字节分块解析 SSE 并按顺序预览，同时给兼容端点发送文字与图片", async () => {
  const bytes = new TextEncoder().encode([
    ": keepalive\r\n\r\n",
    'data: {"choices":[\r\ndata: {"delta":{"content":"图"}}]}\r\n\r\n',
    'data: {"choices":[{"delta":{"content":"示"}}]}\n\n',
    'data: {"choices":[],"usage":{"total_tokens":3}}\n\n',
    "data: [DONE]\n\n",
  ].join(""));
  const transport = vi.fn(async (_url: URL, _init: RequestInit) => new Response(new ReadableStream({
    start(controller) {
      for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
      controller.close();
    },
  })));
  vi.stubGlobal("fetch", transport);
  const deltas: string[] = [];
  await expect(complete({ ...request(), onDelta: delta => deltas.push(delta) })).resolves.toBe("图示");
  expect(deltas).toEqual(["图", "示"]);
  const [url, init] = transport.mock.calls[0];
  expect(url.pathname).toBe("/v1/chat/completions");
  expect(new Headers(init.headers).get("Authorization")).toBe(`Bearer ${apiKey}`);
  expect(JSON.parse(String(init.body))).toMatchObject({
    stream: true,
    messages: [{ role: "system" }, { role: "user", content: [textPart, imagePart] }],
  });
});

it.each([
  ["http", () => new Response(apiKey, { status: 401 }), { status: 401 }],
  ["network", () => { throw new Error(apiKey); }, {}],
  ["incomplete", () => new Response(`data: {"error":"${apiKey}"}\n\n`), {}],
])("%s 失败给出可判断的错误而不回显服务端异常内容或密钥", async (code, respond, fields) => {
  vi.stubGlobal("fetch", vi.fn(respond));
  const failure = complete(request());
  await expect(failure).rejects.toMatchObject({ code, ...fields });
  await expect(failure).rejects.not.toThrow(apiKey);
});

it("流截断时不把已经预览过的片段当成完整结果", async () => {
  vi.stubGlobal("fetch", vi.fn(() => new Response('data: {"choices":[{"delta":{"content":"partial"}}]}\n\n')));
  await expect(complete(request())).rejects.toMatchObject({ code: "incomplete" });
});

it("流式预览期间取消会中止传输并保留取消原因", async () => {
  const controller = new AbortController();
  const reason = new Error("caller aborted");
  vi.stubGlobal("fetch", vi.fn((_url: URL, { signal }: RequestInit) => {
    return new Response(new ReadableStream({
      start(stream) {
        signal?.addEventListener("abort", () => stream.error(signal.reason), { once: true });
        stream.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"partial"}}]}\n\n'));
      },
    }));
  }));
  await expect(complete({
    ...request(),
    signal: controller.signal,
    onDelta: () => controller.abort(reason),
  })).rejects.toBe(reason);
});
