export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** JSON.stringify with sorted object keys, so equal inputs give equal strings. */
export function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries
      .map(([key, item]) => `${JSON.stringify(key)}:${stableStringify(item)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

export function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(0, max))}\n…[truncated ${text.length - max} characters]`;
}

const SECRET_PATTERNS: RegExp[] = [
  /sk-[A-Za-z0-9_-]{20,}/g,
  /AIza[0-9A-Za-z_-]{30,}/g,
  /gh[pousr]_[A-Za-z0-9]{30,}/g,
  /xox[baprs]-[A-Za-z0-9-]{10,}/g,
  /Bearer\s+[A-Za-z0-9._~+/=-]{20,}/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
];

/** Strip well-known credential shapes before text is sent back to a model. */
export function redactSecrets(text: string): string {
  return SECRET_PATTERNS.reduce(
    (current, pattern) => current.replace(pattern, "[REDACTED]"),
    text,
  );
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error("aborted"));
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error("aborted"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/** Reject as soon as `signal` aborts, otherwise settle like `promise`. */
export function raceAbort<T>(
  promise: Promise<T>,
  signal: AbortSignal,
): Promise<T> {
  if (signal.aborted) return Promise.reject(new Error("aborted"));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new Error("aborted"));
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

/**
 * Minimal JSON-schema check (required keys and primitive types). It exists so
 * a model's malformed arguments become a clear tool error it can correct,
 * instead of an exception deep inside a tool.
 */
/**
 * Compact one-line description of a tool's parameters ("query (string, required),
 * limit (integer)"). Appended to argument errors so the model can correct the call
 * in the very next turn instead of guessing what the tool expects.
 */
export function describeParameters(schema: Record<string, unknown>, maxProps = 12): string {
  const properties =
    schema.properties && typeof schema.properties === "object"
      ? (schema.properties as Record<string, { type?: unknown }>)
      : {};
  const required = new Set(Array.isArray(schema.required) ? (schema.required as string[]) : []);
  const entries = Object.entries(properties);
  if (!entries.length) return "no arguments";
  const shown = entries.slice(0, maxProps).map(([key, value]) => {
    const type = typeof value?.type === "string" ? value.type : "any";
    return `${key} (${type}${required.has(key) ? ", required" : ""})`;
  });
  const more = entries.length > maxProps ? `, +${entries.length - maxProps} more` : "";
  return `${shown.join(", ")}${more}`;
}

export function validateArguments(
  schema: Record<string, unknown>,
  args: Record<string, unknown>,
): string | null {
  const properties =
    schema.properties && typeof schema.properties === "object"
      ? (schema.properties as Record<string, { type?: string }>)
      : {};
  const required = Array.isArray(schema.required)
    ? (schema.required as string[])
    : [];
  for (const key of required) {
    if (args[key] === undefined || args[key] === null)
      return `Missing required argument "${key}".`;
  }
  for (const [key, value] of Object.entries(args)) {
    const expected = properties[key]?.type;
    if (!expected || value === undefined || value === null) continue;
    const actual = Array.isArray(value) ? "array" : typeof value;
    const ok =
      expected === "integer"
        ? Number.isInteger(value)
        : expected === "number"
          ? typeof value === "number"
          : actual === expected;
    if (!ok) return `Argument "${key}" must be of type ${expected}.`;
  }
  if (schema.additionalProperties === false) {
    const unknown = Object.keys(args).filter((key) => !(key in properties));
    if (unknown.length) return `Unknown argument(s): ${unknown.join(", ")}.`;
  }
  return null;
}

/** Default and maximum wall-clock deadline for file_run / skill_run scripts. */
export const DEFAULT_SCRIPT_DEADLINE_SECONDS = 60;
export const MAX_SCRIPT_DEADLINE_SECONDS = 1800;

/** Deadline in ms for a script run: the requested seconds clamped to 1..1800, or the 60 s default. Never 0 (unbounded). */
export function scriptDeadlineMs(requestedSeconds: unknown): number {
  const requested = Number(requestedSeconds);
  const seconds = Number.isFinite(requested) && requested > 0
    ? Math.min(MAX_SCRIPT_DEADLINE_SECONDS, Math.max(1, Math.floor(requested)))
    : DEFAULT_SCRIPT_DEADLINE_SECONDS;
  return seconds * 1000;
}

/** Combine an optional parent AbortSignal with a hard timeout so internal auxiliary LLM calls never hang forever. */
export function withBoundedSignal(
  parentSignal: AbortSignal | undefined,
  timeoutMs = 45_000,
): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController();
  const onParentAbort = () => controller.abort(parentSignal?.reason);
  if (parentSignal) {
    if (parentSignal.aborted) controller.abort(parentSignal.reason);
    else parentSignal.addEventListener("abort", onParentAbort, { once: true });
  }
  const ms = Number.isFinite(timeoutMs) && timeoutMs > 0 ? Math.floor(timeoutMs) : 45_000;
  const timer = setTimeout(() => {
    const err = new Error(`Auxiliary model request timed out after ${ms}ms`);
    err.name = "LLMTimeoutError";
    controller.abort(err);
  }, ms);
  timer.unref?.();
  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      parentSignal?.removeEventListener("abort", onParentAbort);
    },
  };
}
