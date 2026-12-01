import { calculateTransientRetryDelayMs, TRANSIENT_RETRY_MAX_DELAY_MS, TRANSIENT_RETRY_MIN_DELAY_MS } from "./retry-policy.js";

describe("transient retry policy", () => {
  it("uses 3s, 6s, 10s exponential delays, then a fixed 5s continuation cadence", () => {
    const policy = { baseDelayMs: 3_000, maxDelayMs: 10_000, maxRetries: 3, continueRetryingEveryMs: 5_000, jitter: false };
    expect([1, 2, 3, 4, 5, 6].map((retry) => calculateTransientRetryDelayMs(retry, policy)))
      .toEqual([3_000, 6_000, 10_000, 5_000, 5_000, 5_000]);
  });

  it("never exceeds the configured cap after applying jitter", () => {
    expect(calculateTransientRetryDelayMs(9, { baseDelayMs: 3_000, maxDelayMs: 10_000 }, () => 1)).toBe(10_000);
  });

  it("caps the fixed continuation cadence at the configured maximum", () => {
    expect(calculateTransientRetryDelayMs(4, {
      baseDelayMs: 3_000, maxDelayMs: 10_000, maxRetries: 3, continueRetryingEveryMs: 20_000, jitter: false,
    })).toBe(10_000);
  });

  it("uses safe defaults for invalid timing values", () => {
    expect(calculateTransientRetryDelayMs(1, { baseDelayMs: Number.NaN, maxDelayMs: Number.POSITIVE_INFINITY }, () => 0))
      .toBe(Math.floor(TRANSIENT_RETRY_MIN_DELAY_MS * 0.8));
    expect(TRANSIENT_RETRY_MAX_DELAY_MS).toBe(12_000);
  });
});

import {
  boundedRetryOptions, DEFAULT_MAX_RETRIES_PER_RUN, DEFAULT_MAX_RETRIES_PER_TURN, isTimeoutFailure,
  NEVER_STOP_RETRY_DELAY_MS, neverStopRetryOptions, resolveRetryCeilings, TRANSIENT_RETRY_CEILING_DELAY_MS,
} from "./retry-policy.js";

describe("boundedRetryOptions", () => {
  it("is bounded per turn and per run, with exponential jittered backoff capped at 15 s", () => {
    const options = boundedRetryOptions();
    expect(NEVER_STOP_RETRY_DELAY_MS).toBe(3_000);
    expect(options).toMatchObject({
      baseDelayMs: 3_000, maxDelayMs: TRANSIENT_RETRY_CEILING_DELAY_MS, maxRetries: DEFAULT_MAX_RETRIES_PER_TURN,
      maxRetriesPerRun: DEFAULT_MAX_RETRIES_PER_RUN, jitter: true, retryPermanentFailures: false,
    });
    expect(Number.isFinite(options.maxRetries)).toBe(true);
    const delays = Array.from({ length: 40 }, (_, index) => calculateTransientRetryDelayMs(index + 1, options, () => 1));
    expect(Math.max(...delays)).toBe(TRANSIENT_RETRY_CEILING_DELAY_MS);
    expect(delays[0]).toBeLessThan(delays[3]);
  });

  it("accepts an explicit delay and never goes below a safe floor", () => {
    expect(boundedRetryOptions(7_000).baseDelayMs).toBe(7_000);
    expect(boundedRetryOptions(1).baseDelayMs).toBe(250);
  });

  it("keeps the deprecated neverStopRetryOptions alias bounded", () => {
    expect(Number.isFinite(neverStopRetryOptions().maxRetries)).toBe(true);
    expect(neverStopRetryOptions().maxRetries).toBeGreaterThan(0);
  });
});

describe("resolveRetryCeilings", () => {
  it("never resolves to an infinite ceiling", () => {
    for (const options of [{}, { maxRetries: Number.POSITIVE_INFINITY }, { maxRetries: Number.NaN }, { maxRetries: -3 }, { maxRetries: 0, continueRetryingEveryMs: 3_000 }]) {
      const ceilings = resolveRetryCeilings(options);
      expect(Number.isFinite(ceilings.perTurn)).toBe(true);
      expect(Number.isFinite(ceilings.perRun)).toBe(true);
      expect(ceilings.perTurn).toBe(DEFAULT_MAX_RETRIES_PER_TURN);
    }
  });

  it("honours explicit finite ceilings, including zero retries", () => {
    expect(resolveRetryCeilings({ maxRetries: 1 })).toEqual({ perTurn: 1, perRun: DEFAULT_MAX_RETRIES_PER_RUN });
    expect(resolveRetryCeilings({ maxRetries: 0 }).perTurn).toBe(0);
    expect(resolveRetryCeilings({ maxRetries: 2, maxRetriesPerRun: 5 })).toEqual({ perTurn: 2, perRun: 5 });
  });
});

describe("isTimeoutFailure", () => {
  it("recognises structured and nested timeouts but not other transient errors", () => {
    expect(isTimeoutFailure(Object.assign(new Error("x"), { status: 408 }))).toBe(true);
    expect(isTimeoutFailure(Object.assign(new Error("x"), { cause: Object.assign(new Error("y"), { code: "UND_ERR_HEADERS_TIMEOUT" }) }))).toBe(true);
    expect(isTimeoutFailure(new Error("Model stream idle timeout after 90000 ms"))).toBe(true);
    expect(isTimeoutFailure(Object.assign(new Error("reset"), { code: "ECONNRESET" }))).toBe(false);
    expect(isTimeoutFailure(Object.assign(new Error("busy"), { status: 503 }))).toBe(false);
  });
});
