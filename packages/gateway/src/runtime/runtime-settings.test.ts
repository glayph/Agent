import { DEFAULT_BACKGROUND_TASK_INACTIVITY_TIMEOUT_MS, DEFAULT_CHAT_INACTIVITY_TIMEOUT_MS, DEFAULT_CHAT_QUEUE_WAIT_MS, DEFAULT_UNKNOWN_MODEL_CONTEXT_ESTIMATE_TOKENS, DEFAULT_MAX_TOOL_ITERATIONS, DEFAULT_MAX_WALL_TIME_MS, DEFAULT_TOOL_TIMEOUT_MS, resolveBackgroundTaskInactivityTimeoutMs, resolveChatInactivityTimeoutMs, resolveChatQueueWaitMs, resolveContextWindowTokens, resolveMaxToolIterations, resolveMaxWallTimeMs, resolveToolFeedbackMaxArgsLength, resolveToolTimeoutMs } from "./runtime-settings.js";

describe("runtime settings defaults", () => {
  it("preserves zero as unlimited tool feedback argument preview length", () => {
    expect(resolveToolFeedbackMaxArgsLength(0)).toBe(0)
    expect(resolveToolFeedbackMaxArgsLength("0")).toBe(0)
    expect(resolveToolFeedbackMaxArgsLength(120)).toBe(120)
    expect(resolveToolFeedbackMaxArgsLength(-1)).toBe(300)
    expect(resolveToolFeedbackMaxArgsLength("bad")).toBe(300)
    expect(resolveToolFeedbackMaxArgsLength(null)).toBe(300)
    expect(resolveToolFeedbackMaxArgsLength(" ")).toBe(300)
  })

  it("uses a bounded tool-call limit from config or the environment", () => {
    expect(resolveMaxToolIterations({ max_tool_iterations: 7 }, {})).toBe(7);
    expect(resolveMaxToolIterations({}, { MIKI_AGENT_MAX_TOOL_ITERATIONS: "9" })).toBe(9);
    expect(resolveMaxToolIterations({ max_tool_iterations: 0 }, {})).toBe(DEFAULT_MAX_TOOL_ITERATIONS);
    expect(resolveMaxToolIterations({ max_tool_iterations: 9000 }, {})).toBe(1000);
    expect(resolveMaxToolIterations({}, {})).toBe(DEFAULT_MAX_TOOL_ITERATIONS);
  });

  it("uses an explicit context window, then the model's real window, and only then the conservative unknown-model context estimate", () => {
    const lookup = (model: string) => (model === "big-model" ? 1_000_000 : undefined);
    expect(resolveContextWindowTokens({ context_window: 131072, max_tokens: 100 }, "big-model", lookup)).toBe(131072);
    // context_window: 0 means "not set": use the model's real window, not 4 x max_completion_tokens.
    expect(resolveContextWindowTokens({ context_window: 0, max_completion_tokens: 16384 }, "big-model", lookup)).toBe(1_000_000);
    // Unknown model or no model: context-size estimate, not a model output-token cap.
    expect(resolveContextWindowTokens({ context_window: 0, max_tokens: 8192 }, "other", lookup)).toBe(32768);
    expect(resolveContextWindowTokens({ context_window: 0, max_tokens: 8192 })).toBe(32768);
    // Optional cap bounds unusually large provider windows without overriding an explicit window.
    expect(resolveContextWindowTokens({ context_window: 0, context_window_cap: 65536 }, "big-model", lookup)).toBe(65536);
    expect(resolveContextWindowTokens({ context_window: 0, context_window_cap: 65536 }, "small-model", () => 32000)).toBe(32000);
    expect(resolveContextWindowTokens({ context_window: 131072, context_window_cap: 65536 }, "big-model", lookup)).toBe(131072);
    expect(resolveContextWindowTokens({})).toBe(DEFAULT_UNKNOWN_MODEL_CONTEXT_ESTIMATE_TOKENS * 4);
  });

  it("uses the built-in model limits by default", () => {
    expect(resolveContextWindowTokens({ context_window: 0, max_completion_tokens: 16384 }, "gemini-3.5-flash-lite")).toBe(1_000_000);
    expect(resolveContextWindowTokens({ context_window: 0, context_window_cap: 65536 }, "gemini-3.5-flash-lite")).toBe(65536);
    expect(resolveContextWindowTokens({ context_window: 0, max_completion_tokens: 16384 }, "some-unknown-model")).toBe(128_000);
  });

  it("uses finite wall-time defaults and honors explicit config/environment overrides", () => {
    expect(resolveMaxWallTimeMs({ max_wall_time_ms: 1500 }, {})).toBe(1500);
    expect(resolveMaxWallTimeMs({ max_wall_time_ms: 0 }, {})).toBe(0);
    expect(resolveMaxWallTimeMs({}, { MIKI_AGENT_MAX_WALL_TIME_MS: "2500" })).toBe(2500);
    expect(resolveMaxWallTimeMs({}, {})).toBe(DEFAULT_MAX_WALL_TIME_MS);
    expect(resolveMaxWallTimeMs({ max_wall_time_ms: -1 }, {})).toBe(DEFAULT_MAX_WALL_TIME_MS);
    expect(resolveMaxWallTimeMs({ max_wall_time_ms: 999999999 }, {})).toBe(24 * 60 * 60 * 1000);
  });
  it("honors foreground and background inactivity settings", () => {
    expect(resolveBackgroundTaskInactivityTimeoutMs({ background_task_inactivity_timeout_ms: 60_000 }, {})).toBe(60_000);
    expect(resolveBackgroundTaskInactivityTimeoutMs({}, { MIKI_BACKGROUND_TASK_INACTIVITY_TIMEOUT_MS: "120000" })).toBe(120_000);
    expect(resolveBackgroundTaskInactivityTimeoutMs({}, {})).toBe(DEFAULT_BACKGROUND_TASK_INACTIVITY_TIMEOUT_MS);
    expect(resolveChatInactivityTimeoutMs({ inactivity_timeout_ms: 60_000 }, {})).toBe(60_000);
    expect(resolveChatInactivityTimeoutMs({}, { MIKI_CHAT_INACTIVITY_TIMEOUT_MS: "90_000" })).toBe(90_000);
    expect(resolveChatInactivityTimeoutMs({}, {})).toBe(DEFAULT_CHAT_INACTIVITY_TIMEOUT_MS);
    expect(resolveChatInactivityTimeoutMs({ inactivity_timeout_ms: 0 }, {})).toBe(0);
  });

});


describe("runtime execution limits", () => {
  it("has a 5 minute generic tool deadline that config can change or opt out of, and the environment cannot", () => {
    expect(DEFAULT_TOOL_TIMEOUT_MS).toBe(300_000)
    expect(resolveToolTimeoutMs({}, {})).toBe(DEFAULT_TOOL_TIMEOUT_MS)
    expect(resolveToolTimeoutMs({ tool_timeout_ms: 45_000 }, {})).toBe(45_000)
    expect(resolveToolTimeoutMs({ tool_timeout_ms: 0 }, {})).toBe(0)
    expect(resolveToolTimeoutMs({ tool_timeout_ms: -5 }, {})).toBe(DEFAULT_TOOL_TIMEOUT_MS)
    expect(resolveToolTimeoutMs({}, { MIKI_AGENT_TOOL_TIMEOUT_MS: "3500" })).toBe(DEFAULT_TOOL_TIMEOUT_MS)
  })

  it("waits indefinitely for a serialized conversation lane and ignores legacy wait caps", () => {
    expect(resolveChatQueueWaitMs({ chat_queue_wait_ms: 8000 }, 1000, {})).toBe(0)
    expect(resolveChatQueueWaitMs({}, 21600000, {})).toBe(0)
    expect(resolveChatQueueWaitMs({}, 0, {})).toBe(DEFAULT_CHAT_QUEUE_WAIT_MS)
    expect(resolveChatQueueWaitMs({}, 1000, { MIKI_CHAT_QUEUE_WAIT_MS: "9000" })).toBe(0)
  })

  it("uses an explicit zero to disable only the foreground inactivity watchdog", () => {
    expect(resolveChatInactivityTimeoutMs({ inactivity_timeout_ms: 0 }, {})).toBe(0)
    expect(resolveChatInactivityTimeoutMs({}, { MIKI_CHAT_INACTIVITY_TIMEOUT_MS: "0" })).toBe(0)
  })
})
