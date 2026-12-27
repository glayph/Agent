import { GoalStack } from "./goal-stack.js";
import { HybridVisionRouter } from "./router.js";
import {
  DEFAULT_VISUAL_LOOP_BUDGET,
  type ActionLine,
  type DeskTransport,
  type FramePacket,
  type GoalCheckpoint,
  type HandoffReason,
  type VisualLoopBudget,
} from "./types.js";

export interface VisualLoopEvents {
  onAction?: (action: ActionLine, goal: GoalCheckpoint) => void;
  onHandoff?: (reason: HandoffReason, message: string, goal: GoalCheckpoint) => void;
  onGoalComplete?: (completed: GoalCheckpoint, resumed?: GoalCheckpoint) => void;
  onIdleTick?: (diffScore: number) => void;
}

/**
 * Continuous 24/7 Autonomous Visual Loop.
 *
 * Observe changed frame (via Rust `miki-desk`) -> stream LLM action lines ->
 * execute via `miki-desk` -> verify frame diff -> loop until `done`, handoff,
 * or safety/budget latch. Zero hardcoded app flows!
 */
export class ContinuousVisualLoop {
  readonly goals = new GoalStack();
  private running = false;
  private framesSent = 0;
  private unchangedStreak = 0;
  private readonly recentHashes: string[] = [];
  private abortController: AbortController | undefined;

  constructor(
    private readonly router: HybridVisionRouter,
    private readonly desk: DeskTransport,
    private readonly budget: VisualLoopBudget = DEFAULT_VISUAL_LOOP_BUDGET,
    private readonly events: VisualLoopEvents = {},
  ) {}

  stop(reason: "safety" | "handoff" | "budget" | "barge-in" = "safety"): void {
    this.running = false;
    this.abortController?.abort();
    try {
      void this.router.getActiveBackend().interrupt(reason).catch(() => {});
    } catch {
      // No backend registered yet; safe no-op.
    }
  }

  private detectOscillation(hash: string): boolean {
    this.recentHashes.push(hash);
    if (this.recentHashes.length > 8) this.recentHashes.shift();
    if (this.recentHashes.length < 6) return false;
    const len = this.recentHashes.length;
    const p2 =
      this.recentHashes[len - 1] === this.recentHashes[len - 3] &&
      this.recentHashes[len - 2] === this.recentHashes[len - 4] &&
      this.recentHashes[len - 3] === this.recentHashes[len - 5];
    const p3 =
      this.recentHashes[len - 1] === this.recentHashes[len - 4] &&
      this.recentHashes[len - 2] === this.recentHashes[len - 5] &&
      this.recentHashes[len - 3] === this.recentHashes[len - 6];
    return p2 || p3;
  }

  /**
   * Run one autonomous visual step against the active goal.
   * Returns `"idle"` when desktop frame has not changed (0 LLM tokens consumed).
   */
  async stepOnce(forceCapture = false): Promise<"idle" | "acted" | "done" | "handoff" | "budget_exhausted"> {
    const goal = this.goals.current();
    if (!goal || goal.status === "paused_handoff") return "idle";

    if (this.framesSent >= this.budget.maxFramesPerTask) {
      this.goals.pauseForHandoff("stuck", "Per-task frame budget reached.");
      this.events.onHandoff?.("stuck", "Per-task frame budget reached.", goal);
      return "budget_exhausted";
    }

    const display = await this.desk.getDisplaySize();
    const capture = await this.desk.capture({
      maxEdge: 1280,
      format: "webp",
      quality: 75,
      onlyIfChanged: !forceCapture,
      diffThreshold: 0.015,
    });

    if (!capture.changed || !capture.dataBase64) {
      this.events.onIdleTick?.(capture.diffScore);
      return "idle";
    }

    if (this.detectOscillation(capture.frameHash)) {
      this.goals.pauseForHandoff("loop", "Visual oscillation loop detected; pausing for guidance.");
      this.events.onHandoff?.("loop", "Visual oscillation loop detected; pausing for guidance.", goal);
      return "handoff";
    }

    const frame: FramePacket = {
      seq: capture.frameId,
      tsMs: Date.now(),
      width: capture.width,
      height: capture.height,
      displayWidth: display.width,
      displayHeight: display.height,
      mime: capture.mime === "image/jpeg" ? "image/jpeg" : "image/webp",
      dataBase64: capture.dataBase64,
      diffScore: capture.diffScore,
      frameHash: capture.frameHash,
    };

    const backend = this.router.getActiveBackend();
    this.abortController = new AbortController();
    this.framesSent += 1;

    const observationHint =
      this.unchangedStreak >= 1
        ? `Previous action caused no visual change (${this.unchangedStreak}/${this.budget.maxUnchangedRetries}).`
        : undefined;

    for await (const action of backend.streamTurn(
      frame,
      {
        goal: goal.goal,
        memo: goal.memo,
        recentActions: goal.recentActions,
        observationHint,
        display,
      },
      this.abortController.signal,
    )) {
      this.events.onAction?.(action, goal);
      if (action.op === "memo") {
        this.goals.updateMemo(String(action.args[0] ?? ""));
        continue;
      }
      if (action.op === "done") {
        const { completed, resumed } = this.goals.completeCurrent();
        if (completed) this.events.onGoalComplete?.(completed, resumed);
        this.unchangedStreak = 0;
        this.framesSent = 0;
        this.recentHashes.length = 0;
        return "done";
      }
      if (action.op === "handoff") {
        const reason = (action.args[0] as HandoffReason) ?? "stuck";
        const msg = String(action.args[1] ?? "Human input required.");
        this.goals.pauseForHandoff(reason, msg);
        this.events.onHandoff?.(reason, msg, goal);
        return "handoff";
      }

      this.goals.recordAction(action.raw);
      await this.desk.executeAction(action, display);
    }

    // Settle delay & verify visual diff after action batch
    await new Promise((resolve) => setTimeout(resolve, this.budget.settleDelayMs));
    const verify = await this.desk.capture({ maxEdge: 1280, onlyIfChanged: true, diffThreshold: 0.005 });
    if (!verify.changed) {
      this.unchangedStreak += 1;
      if (this.unchangedStreak >= this.budget.maxUnchangedRetries) {
        this.goals.pauseForHandoff("stuck", "Screen did not change after repeated actions.");
        this.events.onHandoff?.("stuck", "Screen did not change after repeated actions.", goal);
        return "handoff";
      }
    } else {
      this.unchangedStreak = 0;
    }

    return "acted";
  }

  async runUntilIdleOrPaused(): Promise<void> {
    this.running = true;
    while (this.running) {
      const outcome = await this.stepOnce(false);
      if (outcome === "idle" || outcome === "handoff" || outcome === "budget_exhausted" || !this.goals.current()) {
        this.running = false;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, this.budget.minTurnIntervalMs));
    }
  }
}
