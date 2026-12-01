/** Default in-place retry bounds for transient model/provider failures. */
export const TRANSIENT_RETRY_MIN_DELAY_MS = 2_000;
export const TRANSIENT_RETRY_MAX_DELAY_MS = 12_000;

export interface TransientRetryDelayOptions {
  baseDelayMs?: number;
  maxDelayMs?: number;
  /** Retry ceiling for one model turn. Always finite; 0 with a continuation cadence is the legacy "unbounded" encoding and resolves to the default ceiling. */
  maxRetries?: number;
  /** Ceiling across the whole run (all turns). Always finite; defaults to {@link DEFAULT_MAX_RETRIES_PER_RUN}. */
  maxRetriesPerRun?: number;
  /** @deprecated Retries are always bounded; this no longer produces an unbounded retry loop. */
  continueRetryingEveryMs?: number;
  /** Disable jitter when a caller requires exact retry intervals. Defaults to enabled. */
  jitter?: boolean;
  /**
   * Also wait and retry (instead of failing the run) when the provider rejects the key (401/403) or
   * reports a billing/quota block (402 / insufficient_quota). The owner can fix a key or top up credit
   * at any moment and quotas reset, so an always-on agent keeps trying. A provider-supplied
   * Retry-After is still honoured as a floor. Never applies to a bad request or an unknown model:
   * repeating the identical request cannot fix those.
   */
  retryPermanentFailures?: boolean;
}

/** Default base pause between model attempts. */
export const NEVER_STOP_RETRY_DELAY_MS = 3_000;
/** Maximum retries for a single model turn before the run fails with an explicit reason. */
export const DEFAULT_MAX_RETRIES_PER_TURN = 3;
/** Maximum retries across all turns of one run. */
export const DEFAULT_MAX_RETRIES_PER_RUN = 10;
/** Upper bound for one transient backoff delay (exponential growth stops here). */
export const TRANSIENT_RETRY_CEILING_DELAY_MS = 15_000;
/** Consecutive identical timeouts allowed before the engine changes strategy (compact context, widen timeout). */
export const DETERMINISTIC_TIMEOUT_STRATEGY_AFTER = 2;
/** Consecutive timeouts after which the run is failed as `model_unavailable`. */
export const DETERMINISTIC_TIMEOUT_GIVE_UP_AFTER = 3;
/** Multiplier applied to provider timeouts once the strategy change has been triggered. */
export const DETERMINISTIC_TIMEOUT_WIDEN_FACTOR = 2;

function positiveIntFromEnv(name: string): number | undefined {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : undefined;
}

/**
 * Bounded, exponential retry options for model calls. Replaces the former unbounded
 * "never stop" policy: every wait now has a ceiling (per turn and per run), backoff grows
 * with jitter up to 15 s, and exhausting the ceiling fails the run with `model.retry_exhausted`.
 * Overrides: `MIKI_MODEL_RETRY_DELAY_MS`, `MIKI_MODEL_RETRY_MAX_RETRIES`, `MIKI_MODEL_RETRY_RUN_CEILING`.
 */
export function boundedRetryOptions(delayMs?: number): Required<Pick<TransientRetryDelayOptions,
  "baseDelayMs" | "maxDelayMs" | "maxRetries" | "maxRetriesPerRun" | "jitter" | "retryPermanentFailures">> {
  const fromEnv = positiveIntFromEnv("MIKI_MODEL_RETRY_DELAY_MS");
  const requested = Number.isFinite(Number(delayMs)) && Number(delayMs) > 0 ? Number(delayMs)
    : fromEnv ?? NEVER_STOP_RETRY_DELAY_MS;
  const base = Math.max(250, Math.floor(requested));
  const perTurn = positiveIntFromEnv("MIKI_MODEL_RETRY_MAX_RETRIES") ?? DEFAULT_MAX_RETRIES_PER_TURN;
  const perRun = Math.max(perTurn, positiveIntFromEnv("MIKI_MODEL_RETRY_RUN_CEILING") ?? DEFAULT_MAX_RETRIES_PER_RUN);
  return {
    baseDelayMs: base,
    maxDelayMs: Math.max(base, TRANSIENT_RETRY_CEILING_DELAY_MS),
    maxRetries: perTurn,
    maxRetriesPerRun: perRun,
    jitter: true,
    retryPermanentFailures: false,
  };
}

/** @deprecated Retries are bounded now; kept as an alias for existing callers. Use {@link boundedRetryOptions}. */
export const neverStopRetryOptions = boundedRetryOptions;

export interface ResolvedRetryCeilings {
  /** Finite retry ceiling for one turn. */
  perTurn: number;
  /** Finite retry ceiling across the whole run. */
  perRun: number;
}

/**
 * Single place that turns caller-provided retry options into finite ceilings. Missing values and the
 * legacy "maxRetries 0 + continueRetryingEveryMs" unbounded encoding both resolve to the defaults, so
 * no code path can retry forever.
 */
export function resolveRetryCeilings(options: TransientRetryDelayOptions = {}): ResolvedRetryCeilings {
  const requested = Number(options.maxRetries);
  const continuation = Number(options.continueRetryingEveryMs);
  const legacyUnbounded = Number.isFinite(requested) && requested === 0 && Number.isFinite(continuation) && continuation > 0;
  const perTurn = options.maxRetries === undefined || legacyUnbounded || !Number.isFinite(requested) || requested < 0
    ? DEFAULT_MAX_RETRIES_PER_TURN
    : Math.floor(requested);
  const requestedRun = Number(options.maxRetriesPerRun);
  const perRun = options.maxRetriesPerRun === undefined || !Number.isFinite(requestedRun) || requestedRun < 0
    ? Math.max(perTurn, DEFAULT_MAX_RETRIES_PER_RUN)
    : Math.floor(requestedRun);
  return { perTurn, perRun };
}

const TIMEOUT_ERROR_CODES = new Set(["ETIMEDOUT", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT", "TIMEOUTERROR", "LLMTIMEOUTERROR"]);

/**
 * True when the failure is a timeout. A timeout of a given prompt tends to repeat identically
 * (deterministic), so the engine switches strategy after the second one instead of retrying blindly.
 */
export function isTimeoutFailure(error: unknown): boolean {
  const pending: unknown[] = [error];
  const seen = new Set<unknown>();
  while (pending.length && seen.size < 8) {
    const current = pending.shift();
    if (!current || typeof current !== "object" || seen.has(current)) continue;
    seen.add(current);
    const value = current as { status?: unknown; code?: unknown; name?: unknown; message?: unknown; cause?: unknown };
    if (value.status === 408) return true;
    for (const candidate of [value.code, value.name]) {
      if (typeof candidate === "string" && TIMEOUT_ERROR_CODES.has(candidate.toUpperCase())) return true;
    }
    if (typeof value.message === "string" && /\b(timed out|idle timeout|timeout after)\b/i.test(value.message)) return true;
    if (value.cause) pending.push(value.cause);
  }
  return false;
}

/**
 * Resolve one retry delay. A finite maxRetries plus continueRetryingEveryMs means: run a
 * bounded exponential burst, then continue at the fixed cadence until recovery/cancellation.
 * The cap is applied after jitter so randomized delays can never exceed maxDelayMs.
 */
export function calculateTransientRetryDelayMs(
  retryCount: number,
  options: TransientRetryDelayOptions = {},
  random: () => number = Math.random,
): number {
  const retry = Math.max(1, Math.floor(Number(retryCount) || 1));
  const rawMaxDelay = Number(options.maxDelayMs);
  const maxDelayMs = Number.isFinite(rawMaxDelay) && rawMaxDelay > 0
    ? Math.max(1, Math.floor(rawMaxDelay))
    : TRANSIENT_RETRY_MAX_DELAY_MS;
  const rawBaseDelay = Number(options.baseDelayMs);
  const baseDelayMs = Math.min(maxDelayMs, Number.isFinite(rawBaseDelay) && rawBaseDelay > 0
    ? Math.max(1, Math.floor(rawBaseDelay))
    : TRANSIENT_RETRY_MIN_DELAY_MS);
  const maxRetries = Number(options.maxRetries);
  const continuationDelayMs = Number(options.continueRetryingEveryMs);
  if (Number.isFinite(maxRetries) && maxRetries >= 0 && retry > Math.floor(maxRetries)
    && Number.isFinite(continuationDelayMs) && continuationDelayMs > 0) {
    return Math.min(maxDelayMs, Math.max(1, Math.floor(continuationDelayMs)));
  }
  const exponentialDelay = Math.min(maxDelayMs, baseDelayMs * (2 ** Math.min(retry - 1, 16)));
  if (options.jitter === false) return Math.max(1, Math.floor(exponentialDelay));
  const randomValue = Math.min(1, Math.max(0, Number(random()) || 0));
  const jittered = Math.floor(exponentialDelay * (0.8 + randomValue * 0.4));
  return Math.min(maxDelayMs, Math.max(1, jittered));
}
