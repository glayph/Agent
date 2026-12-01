import { TokenBudgetManager } from "@miki/core/token-budget-manager";
import { getLocalModelContextTokens } from "@miki/core/plugins/providers";

const budgetManager = new TokenBudgetManager();

/** Runtime defaults mirrored from the Settings form so an unset config value
 * has the same effective behavior as the UI's default state. */
export const DEFAULT_UNKNOWN_MODEL_CONTEXT_ESTIMATE_TOKENS = 32768;
export const DEFAULT_MAX_TOOL_ITERATIONS = 100;
export const DEFAULT_MAX_WALL_TIME_MS = 30 * 60 * 1000;
/** Generic tool deadline when config does not set one. A tool with its own deadline/lease overrides it; `tool_timeout_ms: 0` opts out. */
export const DEFAULT_TOOL_TIMEOUT_MS = 300_000;
export const DEFAULT_CHAT_QUEUE_WAIT_MS = 0;
/** A stalled foreground run is stopped after 15 minutes when no healthy operation is active. */
export const DEFAULT_CHAT_INACTIVITY_TIMEOUT_MS = 15 * 60 * 1000;
export const DEFAULT_BACKGROUND_TASK_INACTIVITY_TIMEOUT_MS = 0;

function positiveInteger(value: unknown): number | undefined {
  const numeric = Number(value);
  return Number.isFinite(numeric) && numeric > 0 ? Math.floor(numeric) : undefined;
}

/** A configured zero intentionally disables argument preview truncation. */
export function resolveToolFeedbackMaxArgsLength(value: unknown, fallback = 300): number {
  if (value === 0 || value === "0") return 0
  if (value === null || value === undefined || (typeof value === "string" && !value.trim())) return fallback
  const numeric = Number(value)
  return Number.isFinite(numeric) && numeric > 0 ? Math.floor(numeric) : fallback
}

export function resolveMaxToolIterations(defaults: Record<string, unknown>, env: NodeJS.ProcessEnv = process.env): number {
  const configured = positiveInteger(env.MIKI_AGENT_MAX_TOOL_ITERATIONS) ?? positiveInteger(defaults.max_tool_iterations);
  return Math.min(1_000, Math.max(1, configured ?? DEFAULT_MAX_TOOL_ITERATIONS));
}

export function resolveMaxWallTimeMs(defaults: Record<string, unknown>, env: NodeJS.ProcessEnv = process.env): number {
  const rawEnv = env.MIKI_AGENT_MAX_WALL_TIME_MS;
  if (rawEnv !== undefined && rawEnv.trim() !== "") {
    const parsed = Number(rawEnv);
    if (Number.isFinite(parsed) && parsed >= 0) return Math.min(24 * 60 * 60 * 1000, Math.floor(parsed));
  }
  const rawConfig = defaults.max_wall_time_ms;
  if (rawConfig !== undefined && rawConfig !== null && !(typeof rawConfig === "string" && !rawConfig.trim())) {
    const parsed = Number(rawConfig);
    if (Number.isFinite(parsed) && parsed >= 0) return Math.min(24 * 60 * 60 * 1000, Math.floor(parsed));
  }
  return DEFAULT_MAX_WALL_TIME_MS;
}

/**
 * Generic tool deadline in ms. Unset uses the 5 minute default, a positive value replaces it and an explicit `0`
 * opts out. Tools with their own deadline or renewable lease (for example terminal_run) are not affected.
 */
export function resolveToolTimeoutMs(defaults: Record<string, unknown>, _env: NodeJS.ProcessEnv = process.env): number {
  const raw = defaults?.tool_timeout_ms;
  if (raw === undefined || raw === null || (typeof raw === "string" && !raw.trim())) return DEFAULT_TOOL_TIMEOUT_MS;
  const numeric = Number(raw);
  if (!Number.isFinite(numeric) || numeric < 0) return DEFAULT_TOOL_TIMEOUT_MS;
  return Math.floor(numeric);
}

/**
 * A conversation lane remains serialized until its holder releases it. Zero means
 * wait without an arbitrary deadline; cancellation is controlled by the caller's signal.
 */
export function resolveChatQueueWaitMs(
  defaults: Record<string, unknown>,
  _runWallTimeMs: number,
  _env: NodeJS.ProcessEnv = process.env,
): number {
  // Session lanes wait until release or explicit owner cancellation; legacy timeout settings are ignored.
  return DEFAULT_CHAT_QUEUE_WAIT_MS;
}

/**
 * Idle watchdog budget. A zero value explicitly disables only the idle watchdog;
 * healthy model/provider waits and active tool calls are excluded by the caller.
 */
export function resolveChatInactivityTimeoutMs(
  defaults: Record<string, unknown>,
  env: NodeJS.ProcessEnv = process.env,
): number {
  const raw = env.MIKI_CHAT_INACTIVITY_TIMEOUT_MS ?? defaults.inactivity_timeout_ms;
  if (raw === undefined || raw === null || (typeof raw === "string" && !raw.trim())) return DEFAULT_CHAT_INACTIVITY_TIMEOUT_MS;
  const numeric = Number(raw);
  if (!Number.isFinite(numeric) || numeric < 0) return DEFAULT_CHAT_INACTIVITY_TIMEOUT_MS;
  return Math.min(24 * 60 * 60 * 1000, Math.floor(numeric));
}

/** Durable background jobs can opt into an idle watchdog without losing checkpoint recovery. */
export function resolveBackgroundTaskInactivityTimeoutMs(
  defaults: Record<string, unknown>,
  env: NodeJS.ProcessEnv = process.env,
): number {
  const raw = env.MIKI_BACKGROUND_TASK_INACTIVITY_TIMEOUT_MS ?? defaults.background_task_inactivity_timeout_ms;
  if (raw === undefined || raw === null || (typeof raw === "string" && !raw.trim())) return DEFAULT_BACKGROUND_TASK_INACTIVITY_TIMEOUT_MS;
  const numeric = Number(raw);
  if (!Number.isFinite(numeric) || numeric < 0) return DEFAULT_BACKGROUND_TASK_INACTIVITY_TIMEOUT_MS;
  return Math.min(24 * 60 * 60 * 1000, Math.floor(numeric));
}

/** Real context window of a model, or undefined when the model is unknown. Injected so tests stay pure. */
export type ModelContextLookup = (model: string) => number | undefined;

const defaultModelContextLookup: ModelContextLookup = (model) => {
  try {
    // A local model's window is whatever llama-server was started with (default 16k), not a catalog guess.
    const local = positiveInteger(getLocalModelContextTokens(model));
    if (local !== undefined) return local;
    return positiveInteger(budgetManager.getModelLimits(model).contextWindowTokens);
  } catch {
    return undefined;
  }
};

/**
 * Order: explicit `context_window` (> 0), then the real window of the active model,
 * and only without a known model an estimate derived from the configured completion-reserve hint.
 */
export function resolveContextWindowTokens(
  defaults: Record<string, unknown>,
  model?: string,
  lookup: ModelContextLookup = defaultModelContextLookup,
): number | undefined {
  const explicit = positiveInteger(defaults.context_window);
  // A positive explicit value is an intentional override. Otherwise, very large
  // provider windows can make ordinary chat prompts grow unnecessarily and slow
  // every request; an optional cap bounds the working context without changing
  // the stored conversation or its searchable memory.
  if (explicit !== undefined) return explicit;
  const cap = positiveInteger(defaults.context_window_cap);
  const modelName = typeof model === "string" ? model.trim() : "";
  const completionHintTokens = positiveInteger(defaults.max_completion_tokens ?? defaults.max_tokens) ?? DEFAULT_UNKNOWN_MODEL_CONTEXT_ESTIMATE_TOKENS;
  const real = modelName ? lookup(modelName) : undefined;
  // Only when the model is unknown: a window guess of 4x the completion hint. This is a token-to-token
  // ratio, not a text conversion, so it is independent of script and is intentionally not language-aware.
  const resolved = real ?? completionHintTokens * 4;
  return cap === undefined ? resolved : Math.min(resolved, cap);
}
