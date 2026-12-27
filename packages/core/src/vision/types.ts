/**
 * Miki v7 Vision & Autonomous Visual Loop Contracts.
 *
 * ZERO hardcoded task workflows, ZERO Python, ZERO Playwright.
 * All reasoning and multi-step decisions come from the configured LLM
 * driven by the user's goal, persistent memory, and latest changed frame.
 */

export type BackendMode = "fast-cloud" | "realtime" | "local";

export type ActionOp =
  | "click"
  | "dclick"
  | "rclick"
  | "drag"
  | "type"
  | "key"
  | "hotkey"
  | "scroll"
  | "wait"
  | "roi"
  | "memo"
  | "done"
  | "handoff";

export type HandoffReason =
  | "password"
  | "captcha"
  | "2fa"
  | "payment"
  | "delete"
  | "send"
  | "stuck"
  | "loop"
  | "elevated_os_prompt"
  | "safety_paused";

export interface FramePacket {
  seq: number;
  tsMs: number;
  width: number;
  height: number;
  displayWidth: number;
  displayHeight: number;
  mime: "image/webp" | "image/jpeg";
  dataBase64: string;
  diffScore: number;
  frameHash: string;
  activeWindowTitle?: string;
}

export interface ActionLine {
  raw: string;
  op: ActionOp;
  args: unknown[];
}

export interface VisionTurnContext {
  goal: string;
  memo: string;
  recentActions: string[];
  observationHint?: string;
  display: { width: number; height: number };
}

export interface VisionBackend {
  readonly mode: BackendMode;
  readonly name: string;
  start(ctx: { goal: string; display: { width: number; height: number } }): Promise<void>;
  streamTurn(
    frame: FramePacket,
    ctx: VisionTurnContext,
    signal: AbortSignal,
  ): AsyncIterable<ActionLine>;
  interrupt(reason: "barge-in" | "frame-invalidated" | "handoff" | "budget" | "safety"): Promise<void>;
  close(): Promise<void>;
}

export interface DeskTransport {
  capture(opts: {
    maxEdge?: number;
    format?: "webp" | "jpeg";
    quality?: number;
    onlyIfChanged?: boolean;
    diffThreshold?: number;
  }): Promise<{
    changed: boolean;
    frameId: number;
    width: number;
    height: number;
    diffScore: number;
    frameHash: string;
    mime?: string;
    dataBase64?: string;
  }>;
  executeAction(action: ActionLine, display: { width: number; height: number }): Promise<void>;
  getDisplaySize(): Promise<{ width: number; height: number }>;
}

export interface VisualLoopBudget {
  maxFramesPerTask: number;
  maxTokensPerHour: number;
  minTurnIntervalMs: number;
  settleDelayMs: number;
  maxUnchangedRetries: number;
}

export const DEFAULT_VISUAL_LOOP_BUDGET: VisualLoopBudget = {
  maxFramesPerTask: 40,
  maxTokensPerHour: 50_000,
  minTurnIntervalMs: 400,
  settleDelayMs: 250,
  maxUnchangedRetries: 3,
};

export interface GoalCheckpoint {
  id: string;
  goal: string;
  memo: string;
  recentActions: string[];
  priority: "normal" | "interrupt";
  createdAtMs: number;
  updatedAtMs: number;
  status: "active" | "suspended" | "paused_handoff" | "completed" | "failed";
  handoffReason?: HandoffReason;
  handoffMessage?: string;
}
