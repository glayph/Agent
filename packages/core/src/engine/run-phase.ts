/**
 * Where is each run right now, and for how long? Derived purely from the engine event stream (plus a few
 * explicit marks from the gateway), so a hung run can be named instead of just "retrying" or "working".
 *
 * Phases: waiting_slot | planning | model_call | model_retry | tool:<name> | waiting_approval | idle
 * Each phase has a budget; a run that stays longer is "stalled" and the report says why.
 */
import type { EngineEvent } from "./types.js";

export type RunPhaseName = "waiting_slot" | "planning" | "model_call" | "model_retry" | "waiting_approval" | "idle" | `tool:${string}`;

export interface RunPhaseBudgets {
  waiting_slot: number;
  planning: number;
  model_call: number;
  model_retry: number;
  waiting_approval: number;
  /** Used for every `tool:*` phase unless the tool reported its own deadline. */
  tool: number;
  idle: number;
}

/** Milliseconds a run may stay in one phase before it is reported as stalled. */
export const DEFAULT_PHASE_BUDGETS: Readonly<RunPhaseBudgets> = Object.freeze({
  waiting_slot: 120_000,
  planning: 120_000,
  model_call: 900_000,
  model_retry: 1_800_000,
  waiting_approval: 3_600_000,
  tool: 360_000,
  idle: 360_000,
});

export interface RunPhaseSnapshot {
  run_id: string;
  phase: RunPhaseName;
  phase_since: string;
  phase_age_ms: number;
  budget_ms: number;
  stalled: boolean;
  /** Last evidence of life: a streamed token, tool heartbeat/output or phase change. */
  last_activity_at: string;
  last_activity_age_ms: number;
  detail?: string;
  /** Human-readable, e.g. "run X has been in tool:terminal_run for 4 min; last output 4 min ago". */
  report: string;
}

interface Entry {
  phase: RunPhaseName;
  since: number;
  lastActivity: number;
  detail?: string;
  budgetMs?: number;
}

const FINISHED_RETENTION_MS = 60_000;

function formatAge(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 90) return `${seconds}s`;
  const minutes = Math.round(seconds / 60);
  return minutes < 120 ? `${minutes} min` : `${Math.round(minutes / 60)} h`;
}

export class RunPhaseTracker {
  private readonly runs = new Map<string, Entry>();
  private readonly finished = new Map<string, number>();

  constructor(
    private readonly budgets: RunPhaseBudgets = { ...DEFAULT_PHASE_BUDGETS },
    private readonly now: () => number = Date.now,
  ) {}

  private set(runId: string, phase: RunPhaseName, detail?: string, budgetMs?: number): void {
    const now = this.now();
    const current = this.runs.get(runId);
    if (current && current.phase === phase && current.detail === detail) {
      current.lastActivity = now;
      return;
    }
    this.runs.set(runId, { phase, since: now, lastActivity: now, ...(detail ? { detail } : {}), ...(budgetMs ? { budgetMs } : {}) });
    this.finished.delete(runId);
  }

  /** Explicit mark from the gateway, e.g. `waiting_slot` before an execution slot is granted. */
  mark(runId: string, phase: RunPhaseName, detail?: string, budgetMs?: number): void {
    this.set(runId, phase, detail, budgetMs);
  }

  /** Evidence of life without a phase change (tool output, streamed token). */
  touch(runId: string): void {
    const entry = this.runs.get(runId);
    if (entry) entry.lastActivity = this.now();
  }

  end(runId: string): void {
    this.runs.delete(runId);
    this.finished.set(runId, this.now());
  }

  /** Feeds one engine event. Safe to call for every event of every run. */
  observe(event: EngineEvent): void {
    const runId = (event as { runId?: string }).runId;
    if (!runId) return;
    switch (event.type) {
      case "run.started":
      case "turn.started":
        this.set(runId, "idle");
        break;
      case "model.call_started":
        this.set(runId, "model_call", event.streaming ? "streaming" : "non-stream");
        break;
      case "message.delta":
        this.touch(runId);
        break;
      case "model.retrying":
        this.set(runId, "model_retry", `retry ${event.retry}, next in ${Math.round(event.delayMs / 1000)}s: ${event.reason.slice(0, 160)}`);
        break;
      case "model.resumed":
      case "model.retry_exhausted":
        this.set(runId, "model_call");
        break;
      case "tool.started":
        this.set(runId, `tool:${event.tool}`, event.callId);
        break;
      case "tool.heartbeat":
        this.touch(runId);
        break;
      case "tool.call": {
        const status = String(event.call?.status ?? "");
        if (status === "awaiting_approval") {
          this.set(runId, "waiting_approval", event.call?.name);
        } else if (status === "running" || status === "requested") {
          this.set(runId, `tool:${event.call?.name || "tool"}`, event.call?.id);
        } else {
          this.set(runId, "idle");
        }
        break;
      }
      case "run.phase": {
        const phaseEvent = event as { phase?: string; status?: string };
        if (phaseEvent.status === "started") {
          this.set(runId, "model_call", phaseEvent.phase || "verification");
        } else {
          this.set(runId, "idle");
        }
        break;
      }
      case "thought":
        this.touch(runId);
        break;
      case "run.finished":
        this.end(runId);
        break;
      default:
        break;
    }
  }

  private budgetFor(phase: RunPhaseName, entry: Entry): number {
    if (entry.budgetMs) return entry.budgetMs;
    if (phase.startsWith("tool:")) return this.budgets.tool;
    return this.budgets[phase as keyof Omit<RunPhaseBudgets, "tool">] ?? this.budgets.idle;
  }

  snapshot(): RunPhaseSnapshot[] {
    const now = this.now();
    for (const [runId, at] of this.finished) if (now - at > FINISHED_RETENTION_MS) this.finished.delete(runId);
    return [...this.runs.entries()].map(([runId, entry]) => {
      const budget = this.budgetFor(entry.phase, entry);
      const phaseAge = now - entry.since;
      const activityAge = now - entry.lastActivity;
      // A phase is stalled when it exceeded its budget AND nothing has shown life for most of that budget.
      const stalled = phaseAge > budget && activityAge > Math.min(budget, 180_000);
      return {
        run_id: runId,
        phase: entry.phase,
        phase_since: new Date(entry.since).toISOString(),
        phase_age_ms: phaseAge,
        budget_ms: budget,
        stalled,
        last_activity_at: new Date(entry.lastActivity).toISOString(),
        last_activity_age_ms: activityAge,
        ...(entry.detail ? { detail: entry.detail } : {}),
        report: `run ${runId} has been in ${entry.phase} for ${formatAge(phaseAge)}; last sign of activity ${formatAge(activityAge)} ago${stalled ? ` (over the ${formatAge(budget)} budget: STALLED)` : ""}${entry.detail ? ` [${entry.detail}]` : ""}.`,
      };
    });
  }

  stalled(): RunPhaseSnapshot[] {
    return this.snapshot().filter((item) => item.stalled);
  }
}
