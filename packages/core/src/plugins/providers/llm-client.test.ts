import { createFetchLLMClient, createRegistryLLMClient, EngineLLMError, parseRetryAfterMs } from "./llm-client.js";

const okBody = { choices: [{ message: { role: "assistant", content: "hi" } }], usage: { total_tokens: 3 } };
const json = (status: number, body: unknown) =>
  ({ ok: status >= 200 && status < 300, status, json: async () => body }) as Response;

describe("createFetchLLMClient", () => {
  it("posts tools and returns the parsed response", async () => {
    const fetchImpl = jest.fn(async () => json(200, okBody));
    const client = createFetchLLMClient({ baseUrl: "http://llm.test/v1/", model: "m", apiKey: "k", fetchImpl: fetchImpl as never, extraBody: { temperature: 0.2 } });
    const tools = [{ type: "function" as const, function: { name: "t", description: "d", parameters: {} } }];
    const response = await client.complete([{ role: "user", content: "hello" }], { tools });
    expect(response.choices?.[0].message?.content).toBe("hi");
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://llm.test/v1/chat/completions");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer k");
    const body = JSON.parse(init.body as string);
    expect(body).toMatchObject({ model: "m", tool_choice: "auto", temperature: 0.2 });
    expect(body.tools).toHaveLength(1);
  });

  it("retries transient failures but not client errors", async () => {
    const flaky = jest.fn()
      .mockResolvedValueOnce(json(503, { error: { message: "busy" } }))
      .mockResolvedValueOnce(json(200, okBody));
    const client = createFetchLLMClient({ baseUrl: "http://x", model: "m", fetchImpl: flaky as never, retryDelayMs: 1 });
    await expect(client.complete([{ role: "user", content: "a" }])).resolves.toBeDefined();
    expect(flaky).toHaveBeenCalledTimes(2);

    const bad = jest.fn(async () => json(401, { error: { message: "bad key" } }));
    const strict = createFetchLLMClient({ baseUrl: "http://x", model: "m", fetchImpl: bad as never, retryDelayMs: 1 });
    await expect(strict.complete([{ role: "user", content: "a" }])).rejects.toThrow("bad key");
    expect(bad).toHaveBeenCalledTimes(1);
  });

  it("rejects a response without choices and gives up after the retries", async () => {
    const noChoices = jest.fn(async () => json(200, {}));
    const client = createFetchLLMClient({ baseUrl: "http://x", model: "m", fetchImpl: noChoices as never });
    await expect(client.complete([{ role: "user", content: "a" }])).rejects.toBeInstanceOf(EngineLLMError);

    const down = jest.fn(async () => { throw new Error("ECONNREFUSED"); });
    const unreachable = createFetchLLMClient({ baseUrl: "http://x", model: "m", fetchImpl: down as never, retries: 1, retryDelayMs: 1 });
    await expect(unreachable.complete([{ role: "user", content: "a" }])).rejects.toThrow("Could not reach");
    expect(down).toHaveBeenCalledTimes(2);
  });

  it("stops immediately when the caller aborts", async () => {
    const controller = new AbortController();
    const slow = jest.fn((_url: string, init: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init.signal?.addEventListener("abort", () => reject(new Error("aborted")));
    }));
    const client = createFetchLLMClient({ baseUrl: "http://x", model: "m", fetchImpl: slow as never });
    const pending = client.complete([{ role: "user", content: "a" }], { signal: controller.signal });
    setTimeout(() => controller.abort(), 10);
    await expect(pending).rejects.toThrow("aborted");
    expect(slow).toHaveBeenCalledTimes(1);
  });
});

describe("createRegistryLLMClient", () => {
  it("preserves provider-advertised vision capability and leaves unknown capability unset", () => {
    const registry = { complete: jest.fn(async () => okBody) } as never;
    expect(createRegistryLLMClient(registry, "vision-model", { supportsVision: true }).supportsVision).toBe(true);
    expect(createRegistryLLMClient(registry, "text-model", { supportsVision: false }).supportsVision).toBe(false);
    expect(createRegistryLLMClient(registry, "unknown-model").supportsVision).toBeUndefined();
  });

  it("routes an explicit credential profile through the provider registry", async () => {
    const complete = jest.fn(async () => okBody);
    const client = createRegistryLLMClient({ complete } as never, "gemini-flash", {
      credentialProfile: "GEMINI_API_KEY_BACKUP",
    });
    expect(client.credentialProfile).toBe("GEMINI_API_KEY_BACKUP");
    expect(client.routeKey).toBe("gemini-flash::credential:GEMINI_API_KEY_BACKUP");
    await client.complete([{ role: "user", content: "a" }]);
    expect(complete).toHaveBeenCalledWith("gemini-flash", expect.any(Array), expect.objectContaining({
      credentialProfile: "GEMINI_API_KEY_BACKUP",
      credentials: undefined,
    }));
  });

  it("passes tools, generation settings, and streaming through the provider registry", async () => {
    const complete = jest.fn(async () => okBody);
    const client = createRegistryLLMClient({ complete } as never, "gemini-flash");
    const onTextDelta = jest.fn();
    await client.complete([{ role: "user", content: "a" }], {
      tools: [{ type: "function", function: { name: "t", description: "d", parameters: {} } }],
      json: true,
      temperature: 0.15,
      maxCompletionTokens: 512,
      thinkingLevel: "low",
      onTextDelta,
    });
    expect(complete).toHaveBeenCalledWith("gemini-flash", expect.any(Array), expect.objectContaining({
      extra: expect.objectContaining({
        tool_choice: "auto",
        response_format: { type: "json_object" },
        temperature: 0.15,
        max_completion_tokens: 512,
        thinking_level: "low",
      }),
      onTextDelta: undefined,
    }));
    await client.complete([{ role: "user", content: "stream me" }], { onTextDelta });
    expect(complete).toHaveBeenLastCalledWith("gemini-flash", expect.any(Array), expect.objectContaining({ onTextDelta }));
  });
});

function sseResponse(lines: string[]): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      // Split mid-line on purpose so the parser must buffer partial chunks.
      const text = lines.map((line) => `data: ${line}\n\n`).join("");
      controller.enqueue(encoder.encode(text.slice(0, 25)));
      controller.enqueue(encoder.encode(text.slice(25)));
      controller.close();
    },
  });
  return { ok: true, status: 200, headers: new Headers({ "content-type": "text/event-stream" }), body } as unknown as Response;
}

describe("createFetchLLMClient streaming", () => {
  it("streams text deltas and assembles the full response", async () => {
    const chunk = (delta: unknown, extra: Record<string, unknown> = {}) => JSON.stringify({ choices: [{ index: 0, delta, ...extra }] });
    const fetchImpl = jest.fn(async () => sseResponse([
      chunk({ role: "assistant", content: "Hel", extra_content: { google: { thought_signature: "message-signature" } } }),
      chunk({ content: "lo " }),
      chunk({ content: "world" }, { finish_reason: "stop" }),
      JSON.stringify({ choices: [], usage: { prompt_tokens: 2, completion_tokens: 3, total_tokens: 5 } }),
      "[DONE]",
    ]));
    const client = createFetchLLMClient({ baseUrl: "http://x", model: "m", fetchImpl: fetchImpl as never });
    const seen: string[] = [];
    const response = await client.complete([{ role: "user", content: "hi" }], { onTextDelta: (d) => seen.push(d) });
    expect(seen).toEqual(["Hel", "lo ", "world"]);
    expect(response.choices?.[0].message?.content).toBe("Hello world");
    expect(response.choices?.[0].message?.extra_content).toEqual({ google: { thought_signature: "message-signature" } });
    expect(response.usage?.total_tokens).toBe(5);
    const body = JSON.parse((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(body).toMatchObject({ stream: true, stream_options: { include_usage: true } });
  });

  it("keeps the first-token budget while SSE heartbeat comments arrive during local prefill", async () => {
    const previousIdle = process.env.MIKI_LOCAL_LLM_IDLE_TIMEOUT_MS;
    process.env.MIKI_LOCAL_LLM_IDLE_TIMEOUT_MS = "1000";
    const encoder = new TextEncoder();
    const response = {
      ok: true,
      status: 200,
      headers: new Headers({ "content-type": "text/event-stream" }),
      body: new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode(": keepalive\n\n"));
          setTimeout(() => controller.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: "hello" } }] })}\n\n`)), 1_500);
          setTimeout(() => { controller.enqueue(encoder.encode("data: [DONE]\n\n")); controller.close(); }, 1_600);
        },
      }),
    } as unknown as Response;
    const fetchImpl = jest.fn(async () => response);
    try {
      const client = createFetchLLMClient({ baseUrl: "http://127.0.0.1:8000/v1", model: "m", fetchImpl: fetchImpl as never });
      const seen: string[] = [];
      const result = await client.complete([{ role: "user", content: "slow prefill" }], { onTextDelta: (delta) => seen.push(delta) });
      expect(result.choices?.[0].message?.content).toBe("hello");
      expect(seen).toEqual(["hello"]);
    } finally {
      if (previousIdle === undefined) delete process.env.MIKI_LOCAL_LLM_IDLE_TIMEOUT_MS;
      else process.env.MIKI_LOCAL_LLM_IDLE_TIMEOUT_MS = previousIdle;
    }
  }, 15_000);

  it("does not allow repeated SSE heartbeat comments to reset the first-token hard deadline", async () => {
    const previousFirst = process.env.MIKI_LOCAL_LLM_FIRST_TOKEN_TIMEOUT_MS;
    const previousIdle = process.env.MIKI_LOCAL_LLM_IDLE_TIMEOUT_MS;
    process.env.MIKI_LOCAL_LLM_FIRST_TOKEN_TIMEOUT_MS = "1000";
    process.env.MIKI_LOCAL_LLM_IDLE_TIMEOUT_MS = "5000";
    const encoder = new TextEncoder();
    const response = {
      ok: true,
      status: 200,
      headers: new Headers({ "content-type": "text/event-stream" }),
      body: new ReadableStream<Uint8Array>({
        start(controller) {
          let count = 0;
          const timer = setInterval(() => {
            count += 1;
            controller.enqueue(encoder.encode(": keepalive\n\n"));
            if (count >= 5) {
              clearInterval(timer);
              controller.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: "too late" } }] })}\n\n`));
              controller.close();
            }
          }, 300);
        },
      }),
    } as unknown as Response;
    try {
      const client = createFetchLLMClient({ baseUrl: "http://127.0.0.1:8000/v1", model: "m", retries: 0, fetchImpl: jest.fn(async () => response) as never });
      await expect(client.complete([{ role: "user", content: "slow prefill" }], { onTextDelta: () => undefined })).rejects.toThrow(/first-token timeout/i);
    } finally {
      if (previousFirst === undefined) delete process.env.MIKI_LOCAL_LLM_FIRST_TOKEN_TIMEOUT_MS;
      else process.env.MIKI_LOCAL_LLM_FIRST_TOKEN_TIMEOUT_MS = previousFirst;
      if (previousIdle === undefined) delete process.env.MIKI_LOCAL_LLM_IDLE_TIMEOUT_MS;
      else process.env.MIKI_LOCAL_LLM_IDLE_TIMEOUT_MS = previousIdle;
    }
  }, 15_000);

  it("assembles streamed tool calls", async () => {
    const chunk = (delta: unknown) => JSON.stringify({ choices: [{ index: 0, delta }] });
    const fetchImpl = jest.fn(async () => sseResponse([
      chunk({ tool_calls: [{ index: 0, id: "c1", function: { name: "read_file", arguments: "{\"pa" } }] }),
      chunk({ tool_calls: [{ index: 0, function: { arguments: "th\":\"a.txt\"}" } }] }),
      "[DONE]",
    ]));
    const client = createFetchLLMClient({ baseUrl: "http://x", model: "m", fetchImpl: fetchImpl as never });
    const response = await client.complete([{ role: "user", content: "hi" }], { onTextDelta: () => undefined });
    const message = response.choices?.[0].message as { tool_calls?: Array<{ id: string; function: { name: string; arguments: string } }> };
    expect(message.tool_calls?.[0]).toMatchObject({ id: "c1", function: { name: "read_file", arguments: "{\"path\":\"a.txt\"}" } });
  });

  it("falls back to a normal completion when the provider rejects streaming", async () => {
    const fetchImpl = jest.fn()
      .mockResolvedValueOnce(json(400, { error: { message: "invalid request", code: "unsupported_parameter", param: "stream_options" } }))
      .mockResolvedValueOnce(json(200, okBody));
    const client = createFetchLLMClient({ baseUrl: "http://x", model: "m", fetchImpl: fetchImpl as never, retryDelayMs: 1 });
    const response = await client.complete([{ role: "user", content: "hi" }], { onTextDelta: () => undefined });
    expect(response.choices?.[0].message?.content).toBe("hi");
    expect(JSON.parse((fetchImpl.mock.calls[1] as unknown as [string, RequestInit])[1].body as string).stream).toBeUndefined();
  });
});

describe("retry timing", () => {
  it("parses Retry-After seconds and dates without truncating provider wait instructions", () => {
    expect(parseRetryAfterMs("2")).toBe(2000);
    expect(parseRetryAfterMs("999999")).toBe(999_999_000);
    expect(parseRetryAfterMs(Date.UTC(2030, 0, 1, 0, 0, 5) ? new Date(Date.UTC(2030, 0, 1, 0, 0, 5)).toUTCString() : "", Date.UTC(2030, 0, 1))).toBe(5000);
    expect(parseRetryAfterMs("garbage")).toBeUndefined();
    expect(parseRetryAfterMs(null)).toBeUndefined();
    expect(parseRetryAfterMs("-3")).toBeUndefined();
  });

  it("waits at least as long as the provider asks on a 429", async () => {
    const limited = jest.fn()
      .mockResolvedValueOnce({ ...json(429, { error: { message: "slow down" } }), headers: new Headers({ "retry-after": "0.2" }) } as Response)
      .mockResolvedValueOnce(json(200, okBody));
    const client = createFetchLLMClient({ baseUrl: "http://x", model: "m", fetchImpl: limited as never, retryDelayMs: 1 });
    const started = Date.now();
    await client.complete([{ role: "user", content: "a" }]);
    expect(Date.now() - started).toBeGreaterThanOrEqual(190);
    expect(limited).toHaveBeenCalledTimes(2);
  });
});
