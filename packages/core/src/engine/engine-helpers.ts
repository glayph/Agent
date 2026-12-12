import type { EngineToolSchema, ModelFailureKind } from "./types.js";

export function compactSchemaValue(value: unknown, descriptionLimit: number, depth = 0): unknown {
  if (depth > 12 || value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((item) => compactSchemaValue(item, descriptionLimit, depth + 1));
  const nestedLimit = Math.min(descriptionLimit, 240);
  const result: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (["$schema", "$comment", "examples", "example", "deprecated", "title"].includes(key)) continue;
    if (key === "description" && typeof child === "string") {
      const limit = depth === 0 ? descriptionLimit : nestedLimit;
      result[key] = child.length > limit
        ? `${child.slice(0, Math.max(0, limit - 3))}...`
        : child;
    } else {
      result[key] = compactSchemaValue(child, descriptionLimit, depth + 1);
    }
  }
  return result;
}

export function compactToolSchema(schema: EngineToolSchema, descriptionLimit: number): EngineToolSchema {
  const description = schema.function.description;
  return {
    type: "function",
    function: {
      name: schema.function.name,
      description: description.length > descriptionLimit
        ? `${description.slice(0, Math.max(0, descriptionLimit - 3))}...`
        : description,
      parameters: compactSchemaValue(schema.function.parameters, descriptionLimit) as Record<string, unknown>,
    },
  };
}

/** Serialize tool results incrementally to avoid allocating a second full-size JSON copy. */
export function boundedSerialize(value: unknown, maxChars: number): string {
  const seen = new WeakSet<object>();
  let output = "";
  let truncated = false;
  const append = (chunk: string) => {
    if (output.length >= maxChars) { truncated = true; return; }
    const remaining = maxChars - output.length;
    if (chunk.length > remaining) { output += chunk.slice(0, remaining); truncated = true; }
    else output += chunk;
  };
  const visit = (item: unknown, depth: number): void => {
    if (truncated) return;
    if (item === null || typeof item === "boolean" || typeof item === "number") { append(String(item)); return; }
    if (typeof item === "string") { append(JSON.stringify(item)); return; }
    if (typeof item === "bigint") { append(JSON.stringify(String(item))); return; }
    if (typeof item === "undefined") { append("null"); return; }
    if (typeof item !== "object") { append(JSON.stringify(String(item))); return; }
    if (seen.has(item)) { append(JSON.stringify("[Circular]")); return; }
    if (depth > 32) { append(JSON.stringify("[Max depth]")); return; }
    seen.add(item);
    if (Array.isArray(item)) {
      append("[");
      for (let i = 0; i < item.length && !truncated; i++) { if (i) append(","); visit(item[i], depth + 1); }
      append("]");
    } else {
      append("{");
      const entries = Object.entries(item as Record<string, unknown>);
      for (let i = 0; i < entries.length && !truncated; i++) {
        if (i) append(",");
        append(JSON.stringify(entries[i][0]) + ":");
        visit(entries[i][1], depth + 1);
      }
      append("}");
    }
    seen.delete(item);
  };
  visit(value, 0);
  return truncated ? output + "…[tool result truncated; inspect via chunked reads or saved artifact]" : output;
}

export function isProviderEntitlementFailure(error: unknown): boolean {
  const value = error && typeof error === "object" ? error as { name?: unknown } : {};
  return value.name === "LLMEntitlementError";
}

export function isAuthenticationFailure(error: unknown): boolean {
  const value = error && typeof error === "object" ? error as { status?: unknown; code?: unknown; name?: unknown } : {};
  const status = typeof value.status === "number" ? value.status : 0;
  if (isProviderEntitlementFailure(error)) return false;
  if (status === 401 || status === 403) return true;
  return value.name === "LLMMissingCredentialError" || value.name === "LLMAuthorizationError";
}

export const TRANSIENT_MODEL_ERROR_CODES = new Set([
  "ECONNRESET", "ECONNREFUSED", "ECONNUNREACH", "EHOSTUNREACH", "ETIMEDOUT",
  "EAI_AGAIN", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_SOCKET", "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_BODY_TIMEOUT",
]);

export function collectErrorCodes(error: unknown): string[] {
  const codes: string[] = [];
  const pending: unknown[] = [error];
  const seen = new Set<unknown>();
  while (pending.length && seen.size < 8) {
    const current = pending.shift();
    if (!current || typeof current !== "object" || seen.has(current)) continue;
    seen.add(current);
    const value = current as { code?: unknown; errno?: unknown; cause?: unknown; name?: unknown };
    for (const candidate of [value.code, value.errno, value.name]) {
      if (typeof candidate === "string" && candidate.trim()) codes.push(candidate.toUpperCase());
    }
    if (value.cause) pending.push(value.cause);
  }
  return codes;
}

export function isTransientModelFailure(error: unknown): boolean {
  const value = error && typeof error === "object" ? error as { status?: unknown; retryable?: unknown; name?: unknown; category?: unknown } : {};
  const status = typeof value.status === "number" ? value.status : 0;
  const permanentProviderFailure = isProviderEntitlementFailure(error) || (value.retryable === false && ["LLMMissingCredentialError", "LLMAuthorizationError"].includes(String(value.name)));
  if (permanentProviderFailure) return false;
  if (status === 401 || status === 403 || status === 400 || status === 404) return false;
  if (status === 408 || status === 429 || status >= 500) return true;
  if (value.retryable === true) return true;
  const category = String(value.category ?? "").trim().toLowerCase();
  if (["provider_network", "provider_rate_limit", "provider_unavailable", "local_model_unavailable"].includes(category)) return true;
  return collectErrorCodes(error).some((code) => TRANSIENT_MODEL_ERROR_CODES.has(code) || code === "TIMEOUTERROR");
}

export function providerFailureKind(error: unknown): ModelFailureKind {
  const value = error && typeof error === "object" ? error as {
    status?: unknown;
    name?: unknown;
    code?: unknown;
    diagnostic?: { providerCode?: unknown; providerType?: unknown };
  } : {};
  const status = typeof value.status === "number" ? value.status : 0;
  const providerCode = String(value.diagnostic?.providerCode ?? value.code ?? "").toLowerCase();
  const providerType = String(value.diagnostic?.providerType ?? "").toLowerCase();
  const structuredIdentifiers = new Set([providerCode, providerType]);
  if (status === 429 || value.name === "LLMRateLimitError" || ["rate_limit_exceeded", "resource_exhausted", "too_many_requests"].some((code) => structuredIdentifiers.has(code))) return "rate_limit";
  if (status === 404 || ["model_not_found", "model_unavailable", "model_not_supported", "unsupported_model", "invalid_model", "not_found"].some((code) => structuredIdentifiers.has(code))) return "model_not_found";
  if (status === 400) return "invalid_request";
  if (status >= 500) return "provider_unavailable";
  if (status === 408 || value.name === "LLMTimeoutError" || collectErrorCodes(error).some((code) => TRANSIENT_MODEL_ERROR_CODES.has(code) || code === "TIMEOUTERROR")) return "network";
  return "transient";
}
