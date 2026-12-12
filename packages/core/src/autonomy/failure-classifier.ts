import { redactSecrets } from "../engine/util.js";
import { classifyTaskError } from "../tasks/task-errors.js";

function errorText(error: unknown): string {
  return redactSecrets(error instanceof Error ? error.message : String(error));
}

/** Lower-cases a failure text and strips volatile parts (numbers, ids) so repeated failures compare equal. */
export function failureWords(text: string): Set<string> {
  const normalized = text
    .toLowerCase()
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, " ")
    .replace(/\b[0-9a-f]{12,}\b/g, " ")
    .replace(/[0-9]+/g, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ");
  return new Set(normalized.split(" ").filter((word) => word.length >= 3));
}

/** True when two failure descriptions say essentially the same thing. */
export function similarFailure(a: string, b: string): boolean {
  const left = failureWords(a);
  const right = failureWords(b);
  if (left.size === 0 && right.size === 0) return a.trim() === b.trim();
  if (left.size === 0 || right.size === 0) return false;
  let shared = 0;
  for (const word of left) if (right.has(word)) shared += 1;
  return shared / (left.size + right.size - shared) >= 0.6;
}

export type FailureKind = "no_provider" | "auth" | "rate_limit" | "network" | "timeout" | "provider_error" | "transient" | "owner_action" | "other";

/** Maps the engine's structured `failureKind` (decided from the original error object) to a supervisor kind. */
export function fromEngineKind(kind: unknown): FailureKind | undefined {
  if (kind === "no_model" || kind === "model_not_found") return "no_provider";
  if (kind === "auth" || kind === "authorization" || kind === "entitlement") return "auth";
  if (kind === "rate_limit") return "rate_limit";
  if (kind === "network") return "network";
  if (kind === "provider_unavailable") return "provider_error";
  if (kind === "model_unavailable") return "timeout";
  if (kind === "transient") return "transient";
  return undefined;
}

/**
 * Classification of an LLM/provider failure. Structured signals always win: the engine's `failureKind`,
 * the error class name and the HTTP status. Message text remains a compatibility
 * fallback for older provider adapters that do not attach structured metadata.
 */
export function classifyFailure(input: unknown): FailureKind {
  const holder = (input && typeof input === "object" ? input : {}) as {
    status?: unknown;
    name?: unknown;
    failureKind?: unknown;
    code?: unknown;
    errno?: unknown;
    cause?: unknown;
  };
  const structured = fromEngineKind(holder.failureKind);
  if (structured) return structured;
  if (holder.name === "NoModelConfiguredError") return "no_provider";
  const taskCategory = classifyTaskError(input).category;
  if (taskCategory === "auth_config") return "auth";
  if (taskCategory === "rate_limit") return "rate_limit";
  if (taskCategory === "transient") return "transient";
  if (["uncertain_side_effect", "permanent_validation", "dependency_blocked"].includes(taskCategory)) return "owner_action";
  const status = typeof holder.status === "number" ? holder.status : undefined;
  if (status === 401 || status === 403) return "auth";
  if (status === 429) return "rate_limit";
  if (status !== undefined && status >= 500) return "provider_error";
  const codes = new Set<string>();
  const pending: unknown[] = [input];
  const seen = new Set<unknown>();
  while (pending.length > 0 && seen.size < 8) {
    const current = pending.shift();
    if (!current || typeof current !== "object" || seen.has(current)) continue;
    seen.add(current);
    const value = current as { code?: unknown; errno?: unknown; cause?: unknown };
    for (const code of [value.code, value.errno]) {
      if (typeof code === "string") codes.add(code.toUpperCase());
    }
    if (value.cause) pending.push(value.cause);
  }
  if (["ECONNRESET", "ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "EPIPE", "ETIMEDOUT", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_SOCKET", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT"].some((code) => codes.has(code))) return "network";
  const text = errorText(input).toLowerCase();
  if (/no model (?:is )?configured|no llm provider|provider .*not configured/.test(text)) return "no_provider";
  if (/incorrect api key|invalid api key|unauthorized|forbidden|authentication|http\s*401|http\s*403/.test(text)) return "auth";
  if (/rate.?limit|quota|too many requests|http\s*429/.test(text)) return "rate_limit";
  if (/http\s*5\d\d|service unavailable|bad gateway|gateway timeout/.test(text)) return "provider_error";
  if (/timed? out|timeout|deadline exceeded/.test(text)) return "timeout";
  if (/econnreset|econnrefused|enotfound|eai_again|epipe|network|fetch failed|socket/.test(text)) return "network";
  return "other";
}
