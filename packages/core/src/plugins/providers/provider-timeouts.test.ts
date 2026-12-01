import http from "node:http";
import type { AddressInfo } from "node:net";
import { OpenAICompatibleAdapter } from "./openai-compatible-adapter.js";
import {
  isLocalBaseUrl, prefillTokensPerSecond, probeConnect, recordPrefillSample, resetPrefillSpeeds, resolveProviderTimeouts,
} from "./provider-timeouts.js";

const ENV = ["MIKI_LOCAL_LLM_CONNECT_TIMEOUT_MS", "MIKI_LOCAL_LLM_FIRST_TOKEN_TIMEOUT_MS", "MIKI_LOCAL_LLM_IDLE_TIMEOUT_MS", "MIKI_LOCAL_LLM_TIMEOUT_MS"];
const saved: Record<string, string | undefined> = {};
beforeEach(() => { for (const k of ENV) { saved[k] = process.env[k]; delete process.env[k]; } resetPrefillSpeeds(); });
afterEach(() => { for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } });

describe("resolveProviderTimeouts", () => {
  it("uses a generous local first-token hard cap for slow prefill", () => {
    expect(resolveProviderTimeouts({ local: true })).toEqual({ connectMs: 5_000, firstTokenMs: 1_800_000, idleMs: 60_000, totalMs: 1_800_000 });
  });

  it("keeps remote providers at 120 s", () => {
    expect(resolveProviderTimeouts({ local: false })).toMatchObject({ firstTokenMs: 120_000, idleMs: 120_000, totalMs: 120_000 });
  });

  it("scales the local hard cap from measured prefill speed and prompt size", () => {
    recordPrefillSample("p|m", 1000, 100_000);
    expect(prefillTokensPerSecond("p|m")).toBeCloseTo(10);
    expect(resolveProviderTimeouts({ local: true, estimatedPromptTokens: 2000, prefillKey: "p|m" }).firstTokenMs).toBe(1_800_000);
    expect(resolveProviderTimeouts({ local: true, estimatedPromptTokens: 10_000, prefillKey: "p|m" }).firstTokenMs).toBe(3_000_000);
    process.env.MIKI_LOCAL_LLM_FIRST_TOKEN_TIMEOUT_MS = "10000";
    expect(resolveProviderTimeouts({ local: true, estimatedPromptTokens: 2000, prefillKey: "p|m" }).firstTokenMs).toBe(600_000);
  });

  it("ignores samples that are too short to be prefill", () => {
    recordPrefillSample("p|m", 1000, 500);
    expect(prefillTokensPerSecond("p|m")).toBeUndefined();
  });

  it("applies the engine's timeout scale, always bounded", () => {
    expect(resolveProviderTimeouts({ local: true, timeoutScale: 2 }).idleMs).toBe(120_000);
    expect(resolveProviderTimeouts({ local: true, timeoutScale: 1e9 }).firstTokenMs).toBe(3_600_000);
  });

  it("honours env overrides and the legacy MIKI_LOCAL_LLM_TIMEOUT_MS", () => {
    process.env.MIKI_LOCAL_LLM_FIRST_TOKEN_TIMEOUT_MS = "500000";
    process.env.MIKI_LOCAL_LLM_TIMEOUT_MS = "75000";
    const t = resolveProviderTimeouts({ local: true });
    expect(t.firstTokenMs).toBe(500_000);
    expect(t.idleMs).toBe(75_000);
  });
});

describe("isLocalBaseUrl", () => {
  it("detects loopback and private addresses only", () => {
    for (const url of ["http://127.0.0.1:8080/v1", "http://localhost:1/v1", "http://192.168.1.5/v1", "http://10.0.0.2/v1", "http://172.20.0.1/v1"]) expect(isLocalBaseUrl(url)).toBe(true);
    for (const url of ["https://api.openai.com/v1", "http://172.32.0.1/v1", "not a url"]) expect(isLocalBaseUrl(url)).toBe(false);
  });
});

function listen(server: http.Server): Promise<number> {
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve((server.address() as AddressInfo).port)));
}
const close = (server: http.Server) => new Promise<void>((resolve) => { server.closeAllConnections?.(); server.close(() => resolve()); });
const sse = (content: string) => `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content } }] })}\n\n`;
const local = (port: number, id: string) => ({ id, displayName: "Local", baseUrl: `http://127.0.0.1:${port}/v1`, emptyApiKeyAllowed: true, local: true });

describe("local provider timeout behaviour", () => {
  it("probeConnect fails fast with ECONNREFUSED when the model server is down", async () => {
    const server = http.createServer(); const port = await listen(server); await close(server);
    await expect(probeConnect(`http://127.0.0.1:${port}/v1`, 2_000)).rejects.toMatchObject({ code: "ECONNREFUSED" });
  });

  it("waits through a slow prefill longer than the idle window, then completes", async () => {
    process.env.MIKI_LOCAL_LLM_IDLE_TIMEOUT_MS = "1000";
    const server = http.createServer(async (req, res) => {
      for await (const _ of req) { /* drain */ }
      res.writeHead(200, { "content-type": "text/event-stream" });
      await new Promise((r) => setTimeout(r, 1_500)); // "prefill" > idle window
      res.write(sse("hello"));
      res.end("data: [DONE]\n\n");
    });
    const port = await listen(server);
    try {
      const response = await new OpenAICompatibleAdapter().complete({
        provider: local(port, "slow-prefill"), model: "m", apiKey: "", messages: [{ role: "user", content: "x" }], onTextDelta: () => undefined,
      });
      expect(response.choices?.[0]?.message?.content).toBe("hello");
    } finally { await close(server); }
  }, 15_000);

  it("does not treat SSE heartbeat comments as the first model token", async () => {
    const previousIdle = process.env.MIKI_LOCAL_LLM_IDLE_TIMEOUT_MS;
    process.env.MIKI_LOCAL_LLM_IDLE_TIMEOUT_MS = "1000";
    const server = http.createServer(async (req, res) => {
      for await (const _ of req) { /* drain */ }
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(": keepalive\n\n");
      await new Promise((r) => setTimeout(r, 1_500)); // longer than idle, but still within first-token cap
      res.write(sse("hello"));
      res.end("data: [DONE]\n\n");
    });
    const port = await listen(server);
    try {
      const response = await new OpenAICompatibleAdapter().complete({
        provider: local(port, "heartbeat-prefill"), model: "m", apiKey: "", messages: [{ role: "user", content: "x" }], onTextDelta: () => undefined,
      });
      expect(response.choices?.[0]?.message?.content).toBe("hello");
    } finally {
      if (previousIdle === undefined) delete process.env.MIKI_LOCAL_LLM_IDLE_TIMEOUT_MS;
      else process.env.MIKI_LOCAL_LLM_IDLE_TIMEOUT_MS = previousIdle;
      await close(server);
    }
  }, 15_000);

  it("does not let repeated SSE heartbeats extend the absolute first-token hard cap", async () => {
    const previousFirst = process.env.MIKI_LOCAL_LLM_FIRST_TOKEN_TIMEOUT_MS;
    const previousIdle = process.env.MIKI_LOCAL_LLM_IDLE_TIMEOUT_MS;
    process.env.MIKI_LOCAL_LLM_FIRST_TOKEN_TIMEOUT_MS = "1000";
    process.env.MIKI_LOCAL_LLM_IDLE_TIMEOUT_MS = "5000";
    const server = http.createServer(async (req, res) => {
      for await (const _ of req) { /* drain */ }
      res.writeHead(200, { "content-type": "text/event-stream" });
      for (let i = 0; i < 5; i += 1) {
        if (res.destroyed) return;
        res.write(": keepalive\n\n");
        await new Promise((r) => setTimeout(r, 300));
      }
      if (!res.destroyed) { res.write(sse("too late")); res.end("data: [DONE]\n\n"); }
    });
    const port = await listen(server);
    try {
      await expect(new OpenAICompatibleAdapter().complete({
        provider: local(port, "heartbeat-hard-cap"), model: "m", apiKey: "", messages: [{ role: "user", content: "x" }], onTextDelta: () => undefined,
      })).rejects.toThrow(/first-token timeout/i);
    } finally {
      if (previousFirst === undefined) delete process.env.MIKI_LOCAL_LLM_FIRST_TOKEN_TIMEOUT_MS;
      else process.env.MIKI_LOCAL_LLM_FIRST_TOKEN_TIMEOUT_MS = previousFirst;
      if (previousIdle === undefined) delete process.env.MIKI_LOCAL_LLM_IDLE_TIMEOUT_MS;
      else process.env.MIKI_LOCAL_LLM_IDLE_TIMEOUT_MS = previousIdle;
      await close(server);
    }
  }, 15_000);

  it("aborts with a first-token timeout when no output ever arrives", async () => {
    process.env.MIKI_LOCAL_LLM_FIRST_TOKEN_TIMEOUT_MS = "1000";
    const server = http.createServer(async (req, res) => {
      for await (const _ of req) { /* drain */ }
      res.writeHead(200, { "content-type": "text/event-stream" });
    });
    const port = await listen(server);
    try {
      await expect(new OpenAICompatibleAdapter().complete({
        provider: local(port, "no-token"), model: "m", apiKey: "", messages: [{ role: "user", content: "x" }], onTextDelta: () => undefined,
      })).rejects.toThrow(/timed out.*first-token/i);
    } finally { await close(server); }
  }, 15_000);

  it("aborts after the inter-token idle window once output has started", async () => {
    process.env.MIKI_LOCAL_LLM_IDLE_TIMEOUT_MS = "1000";
    const server = http.createServer(async (req, res) => {
      for await (const _ of req) { /* drain */ }
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(sse("started"));
    });
    const port = await listen(server);
    try {
      await expect(new OpenAICompatibleAdapter().complete({
        provider: local(port, "idle"), model: "m", apiKey: "", messages: [{ role: "user", content: "x" }], onTextDelta: () => undefined,
      })).rejects.toThrow(/timed out.*idle/i);
    } finally { await close(server); }
  }, 15_000);

  it("streams even without a text listener, so a long generation is never cut by a total timeout", async () => {
    process.env.MIKI_LOCAL_LLM_IDLE_TIMEOUT_MS = "1000";
    const server = http.createServer(async (req, res) => {
      let body = ""; for await (const part of req) body += part;
      expect(JSON.parse(body).stream).toBe(true);
      res.writeHead(200, { "content-type": "text/event-stream" });
      for (const piece of ["a", "b", "c"]) { res.write(sse(piece)); await new Promise((r) => setTimeout(r, 400)); }
      res.end("data: [DONE]\n\n");
    });
    const port = await listen(server);
    try {
      const response = await new OpenAICompatibleAdapter().complete({
        provider: local(port, "stream-forced"), model: "m", apiKey: "", messages: [{ role: "user", content: "x" }],
      });
      expect(response.choices?.[0]?.message?.content).toBe("abc");
    } finally { await close(server); }
  }, 15_000);
});
