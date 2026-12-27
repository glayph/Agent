/**
 * One timeout model for every OpenAI-compatible request path (provider adapter and fetch client).
 *
 * Four independent timeouts replace the former single "90 s for everything" value, which cut off
 * slow local models during prompt processing (prefill) and in long non-stream completions:
 *
 *  - connect     : TCP reachability of the server (local providers only; probed before the request).
 *  - firstToken  : remote providers use a deadline; local providers use a generous, configurable prefill hard cap.
 *  - idle        : maximum silence between two streamed chunks once output has started.
 *  - total       : only for non-stream requests; local providers stream, so they have no total limit
 *                  (the generous cap below applies only to the non-stream fallback).
 *
 * Environment overrides (milliseconds), local providers:
 *   MIKI_LOCAL_LLM_CONNECT_TIMEOUT_MS      default 5 000
 *   MIKI_LOCAL_LLM_FIRST_TOKEN_TIMEOUT_MS  default 1 800 000 (30 min); explicit value overrides the default
 *   MIKI_LOCAL_LLM_IDLE_TIMEOUT_MS         default 60 000
 *   MIKI_LOCAL_LLM_TIMEOUT_MS              legacy: sets the idle timeout when the idle variable is unset
 */
import net from "node:net";

export interface ProviderTimeoutProfile {
  connectMs: number;
  firstTokenMs: number;
  idleMs: number;
  /** Total limit for a non-stream request. */
  totalMs: number;
}

export interface ResolveProviderTimeoutsInput {
  local: boolean;
  /** Explicit caller timeout; replaces first-token, idle and total (never connect). */
  timeoutMs?: number;
  /** Multiplier set by the engine after repeated identical timeouts. */
  timeoutScale?: number;
  /** Estimated prompt size, used to size the first-token timeout from measured prefill speed. */
  estimatedPromptTokens?: number;
  /** Key for the measured prefill speed, e.g. `provider|model`. */
  prefillKey?: string;
}

export const LOCAL_CONNECT_TIMEOUT_MS = 5_000;
export const LOCAL_FIRST_TOKEN_TIMEOUT_MS = 1_800_000;
export const LOCAL_IDLE_TIMEOUT_MS = 60_000;
/** Cap for a non-stream local request (only reached when a server rejects streaming). */
export const LOCAL_NON_STREAM_TOTAL_MS = 180_000;
export const REMOTE_CONNECT_TIMEOUT_MS = 10_000;
export const REMOTE_TIMEOUT_MS = 120_000;
/** Upper bounds: scaling and prefill estimates never make a wait unbounded. */
export const MAX_FIRST_TOKEN_TIMEOUT_MS = 3_600_000;
export const MAX_IDLE_TIMEOUT_MS = 300_000;
/** Multiplier on `promptTokens / prefillSpeed` used for the adaptive first-token timeout. */
export const PREFILL_SAFETY_FACTOR = 3;

function envMs(name: string, minimum: number): number | undefined {
  const value = Number.parseInt(process.env[name] ?? "", 10);
  return Number.isFinite(value) && value >= minimum ? value : undefined;
}

// ---------------------------------------------------------------------------
// Measured prefill speed
// ---------------------------------------------------------------------------

const prefillSpeeds = new Map<string, number>();
/** Smoothing weight of the newest sample. */
const PREFILL_EWMA_ALPHA = 0.4;
/** Samples faster than this are mostly connection overhead or a warm prompt cache, not prefill. */
const MIN_PREFILL_SAMPLE_MS = 2_000;

/** Rough token estimate (about 3.5 bytes per token for mixed English/code/Bengali text). */
export function estimateTokensFromBytes(bytes: number): number {
  return Math.max(1, Math.ceil(Math.max(0, bytes) / 3.5));
}

/** Records one first-token measurement; ignores samples too short to say anything about prefill. */
export function recordPrefillSample(key: string, promptTokens: number, firstTokenMs: number): void {
  if (!Number.isFinite(promptTokens) || !Number.isFinite(firstTokenMs)) return;
  if (promptTokens < 64 || firstTokenMs < MIN_PREFILL_SAMPLE_MS) return;
  const speed = promptTokens / (firstTokenMs / 1_000);
  const previous = prefillSpeeds.get(key);
  prefillSpeeds.set(key, previous === undefined ? speed : previous * (1 - PREFILL_EWMA_ALPHA) + speed * PREFILL_EWMA_ALPHA);
}

/** Measured prefill speed in tokens per second, if any sample exists. */
export function prefillTokensPerSecond(key: string): number | undefined {
  return prefillSpeeds.get(key);
}

/** Test helper. */
export function resetPrefillSpeeds(): void {
  prefillSpeeds.clear();
}

// ---------------------------------------------------------------------------
// Resolution
// ---------------------------------------------------------------------------

function clampScale(scale: number | undefined): number {
  const value = Number(scale);
  return Number.isFinite(value) && value > 1 ? Math.min(value, 8) : 1;
}

/** Resolves the four timeout values for one request. Local prefill always has a generous hard deadline. */
export function resolveProviderTimeouts(input: ResolveProviderTimeoutsInput): ProviderTimeoutProfile {
  const scale = clampScale(input.timeoutScale);
  const explicit = Number.isFinite(Number(input.timeoutMs)) && Number(input.timeoutMs) > 0 ? Math.floor(Number(input.timeoutMs)) : undefined;

  if (!input.local) {
    const base = explicit ?? REMOTE_TIMEOUT_MS;
    return {
      connectMs: REMOTE_CONNECT_TIMEOUT_MS,
      firstTokenMs: Math.min(MAX_FIRST_TOKEN_TIMEOUT_MS, Math.ceil(base * scale)),
      idleMs: Math.min(MAX_IDLE_TIMEOUT_MS, Math.ceil(base * scale)),
      totalMs: Math.min(MAX_FIRST_TOKEN_TIMEOUT_MS, Math.ceil(base * scale)),
    };
  }

  const connectMs = envMs("MIKI_LOCAL_LLM_CONNECT_TIMEOUT_MS", 1_000) ?? LOCAL_CONNECT_TIMEOUT_MS;
  // A per-request timeout is authoritative; environment configuration supplies the default.
  const configuredFirstToken = explicit ?? envMs("MIKI_LOCAL_LLM_FIRST_TOKEN_TIMEOUT_MS", 1_000);
  const idleBase = envMs("MIKI_LOCAL_LLM_IDLE_TIMEOUT_MS", 1_000) ?? envMs("MIKI_LOCAL_LLM_TIMEOUT_MS", 60_000) ?? LOCAL_IDLE_TIMEOUT_MS;

  // Local prompt prefill can be slow, so use a generous default hard cap rather than the remote
  // provider timeout. A measured prefill rate and prompt estimate can extend it, within the hard max.
  // Owners can tune the base with MIKI_LOCAL_LLM_FIRST_TOKEN_TIMEOUT_MS or a request timeout.
  let firstTokenBase = configuredFirstToken ?? LOCAL_FIRST_TOKEN_TIMEOUT_MS;
  const speed = input.prefillKey ? prefillTokensPerSecond(input.prefillKey) : undefined;
  if (speed && speed > 0 && input.estimatedPromptTokens && input.estimatedPromptTokens > 0) {
    firstTokenBase = Math.max(firstTokenBase, Math.ceil((input.estimatedPromptTokens / speed) * PREFILL_SAFETY_FACTOR * 1_000));
  }
  const idle = explicit !== undefined ? explicit : idleBase;
  return {
    connectMs,
    firstTokenMs: Math.min(MAX_FIRST_TOKEN_TIMEOUT_MS, Math.ceil(firstTokenBase * scale)),
    idleMs: Math.min(MAX_IDLE_TIMEOUT_MS, Math.ceil(idle * scale)),
    totalMs: Math.min(MAX_FIRST_TOKEN_TIMEOUT_MS, Math.ceil((explicit ?? firstTokenBase) * scale)),
  };
}

// ---------------------------------------------------------------------------
// Local-provider detection and connect probe
// ---------------------------------------------------------------------------

/** True for loopback and private-network hosts, where a model server runs on the owner's own machine/LAN. */
export function isLocalBaseUrl(baseUrl: string): boolean {
  let host: string;
  try { host = new URL(baseUrl).hostname.toLowerCase().replace(/^\[|\]$/g, ""); }
  catch { return false; }
  if (host === "localhost" || host.endsWith(".localhost") || host === "::1") return true;
  const parts = host.split(".").map((part) => Number(part));
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return false;
  const [a, b] = parts;
  return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}

/** A provider counts as local when it says so, or when its endpoint is a loopback/private address. */
export function isLocalProvider(provider: { local?: boolean; baseUrl: string }): boolean {
  return provider.local === true || isLocalBaseUrl(provider.baseUrl);
}

/**
 * Opens and immediately closes a TCP connection to the endpoint. Gives a fast, explicit failure
 * (`ECONNREFUSED`, or a `TimeoutError` after `connectMs`) when the model server is down, instead of
 * waiting out the long first-token timeout. Headers of a local streaming response only arrive with
 * the first token, so plain `fetch` cannot tell "server down" from "still processing the prompt".
 */
export function probeConnect(baseUrl: string, connectMs: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    let url: URL;
    try { url = new URL(baseUrl); } catch { return resolve(); }
    const port = Number(url.port) || (url.protocol === "https:" ? 443 : 80);
    const host = url.hostname.replace(/^\[|\]$/g, "");
    const socket = net.connect({ host, port });
    let settled = false;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      socket.destroy();
      if (error) reject(error); else resolve();
    };
    const timer = setTimeout(
      () => finish(new DOMException(`Model server connect timeout after ${connectMs} ms.`, "TimeoutError")),
      connectMs,
    );
    const onAbort = () => finish(new Error("aborted"));
    if (signal?.aborted) return onAbort();
    signal?.addEventListener("abort", onAbort, { once: true });
    socket.once("connect", () => finish());
    socket.once("error", (error) => finish(error));
  });
}

// ---------------------------------------------------------------------------
// Streaming reads
// ---------------------------------------------------------------------------

export type StreamPhase = "first-token" | "idle";

/** Timeout error with a message that says which phase expired. Its name is `TimeoutError`. */
export function streamTimeoutError(phase: StreamPhase, ms: number): DOMException {
  return new DOMException(
    phase === "first-token"
      ? `Model first-token timeout after ${ms} ms (no output yet; prompt processing may still be running).`
      : `Model stream idle timeout after ${ms} ms.`,
    "TimeoutError",
  );
}

/**
 * Reads one chunk with the timeout of the current phase. A zero timeout is reserved for explicit
 * callers that deliberately disable a phase deadline; normal local provider requests have a hard cap.
 */
export async function readChunkWithTimeout(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  phase: StreamPhase,
  ms: number,
  requestController: AbortController,
): Promise<Awaited<ReturnType<ReadableStreamDefaultReader<Uint8Array>["read"]>>> {
  if (ms <= 0) return reader.read();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timed = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      const error = streamTimeoutError(phase, ms);
      requestController.abort(error);
      reject(error);
    }, ms);
  });
  try { return await Promise.race([reader.read(), timed]); }
  finally { if (timer) clearTimeout(timer); }
}
