import crypto from "node:crypto";
import type { GoalCheckpoint, HandoffReason } from "./types.js";

/**
 * Dynamic Goal Stack for Miki v7 24/7 autonomous operation.
 *
 * When a user injects a new high-priority request mid-task (e.g. installing or
 * uninstalling an app, checking something, fixing an error), the active goal
 * is suspended with its memo & recent action history. Once the interrupt goal
 * finishes (`done`), the supervisor automatically pops and resumes the prior
 * incomplete goal using a fresh screenshot from `miki-desk`.
 */
export class GoalStack {
  private readonly stack: GoalCheckpoint[] = [];
  private readonly completed: GoalCheckpoint[] = [];

  pushGoal(goal: string, priority: "normal" | "interrupt" = "normal"): GoalCheckpoint {
    const now = Date.now();
    const active = this.current();
    if (active && priority === "interrupt") {
      active.status = "suspended";
      active.updatedAtMs = now;
    }

    const checkpoint: GoalCheckpoint = {
      id: `goal_${crypto.randomUUID().slice(0, 8)}`,
      goal: goal.trim(),
      memo: "",
      recentActions: [],
      priority,
      createdAtMs: now,
      updatedAtMs: now,
      status: "active",
    };

    if (priority === "interrupt" || this.stack.length === 0) {
      this.stack.push(checkpoint);
    } else {
      checkpoint.status = "suspended";
      this.stack.unshift(checkpoint);
    }
    return checkpoint;
  }

  current(): GoalCheckpoint | undefined {
    for (let i = this.stack.length - 1; i >= 0; i--) {
      if (this.stack[i].status !== "completed" && this.stack[i].status !== "failed") {
        return this.stack[i];
      }
    }
    return undefined;
  }

  updateMemo(memo: string): void {
    const cur = this.current();
    if (!cur) return;
    cur.memo = memo.trim().slice(0, 240);
    cur.updatedAtMs = Date.now();
  }

  recordAction(rawAction: string): void {
    const cur = this.current();
    if (!cur) return;
    cur.recentActions.push(rawAction);
    if (cur.recentActions.length > 10) {
      cur.recentActions = cur.recentActions.slice(-10);
    }
    cur.updatedAtMs = Date.now();
  }

  pauseForHandoff(reason: HandoffReason, message: string): GoalCheckpoint | undefined {
    const cur = this.current();
    if (!cur) return undefined;
    cur.status = "paused_handoff";
    cur.handoffReason = reason;
    cur.handoffMessage = message;
    cur.updatedAtMs = Date.now();
    return cur;
  }

  resumeCurrent(): GoalCheckpoint | undefined {
    const cur = this.current();
    if (!cur) return undefined;
    cur.status = "active";
    cur.handoffReason = undefined;
    cur.handoffMessage = undefined;
    cur.updatedAtMs = Date.now();
    return cur;
  }

  /**
   * Mark the active goal complete and automatically activate the next
   * suspended/incomplete goal on the stack if one exists.
   */
  completeCurrent(): { completed: GoalCheckpoint | undefined; resumed: GoalCheckpoint | undefined } {
    const cur = this.stack.pop();
    if (!cur) return { completed: undefined, resumed: undefined };
    cur.status = "completed";
    cur.updatedAtMs = Date.now();
    this.completed.push(cur);

    const next = this.current();
    if (next && (next.status === "suspended" || next.status === "paused_handoff")) {
      next.status = "active";
      next.handoffReason = undefined;
      next.handoffMessage = undefined;
      next.updatedAtMs = Date.now();
      return { completed: cur, resumed: next };
    }
    return { completed: cur, resumed: undefined };
  }

  failCurrent(reason: string): GoalCheckpoint | undefined {
    const cur = this.stack.pop();
    if (!cur) return undefined;
    cur.status = "failed";
    cur.handoffMessage = reason;
    cur.updatedAtMs = Date.now();
    return cur;
  }

  snapshot(): { stack: GoalCheckpoint[]; completedCount: number } {
    return {
      stack: this.stack.map((item) => ({ ...item, recentActions: [...item.recentActions] })),
      completedCount: this.completed.length,
    };
  }
}
