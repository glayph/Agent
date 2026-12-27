export type PermissionClass = "allow" | "auto_bounded" | "physical_confirm";

const READ_ONLY_TOOLS = new Set([
  "computer_capabilities",
  "computer_observe",
  "computer_list_windows",
  "computer_list_displays",
  "computer_list_applications",
  "computer_list_processes",
  "computer_list_browser_profiles",
  "computer_get_system_info",
  "computer_screenshot",
  "computer_verify",
  "computer_wait",
]);

const DESTRUCTIVE_ACTION_PATTERN =
  /\b(delete|remove|format|shutdown|restart|reboot|uninstall|purchase|checkout|pay|payment|send email|send message|transfer|confirm order|rm -rf)\b/i;

const SENSITIVE_WINDOW_PATTERN =
  /\b(1password|bitwarden|keepass|lastpass|keychain|credential|password manager|bank|paypal|stripe checkout|meta mask|metamask|phantom wallet)\b/i;

export interface KillSwitchState {
  aborted: boolean;
  reason?: string;
  lastEscapeAtMs: number;
  pausedByUser: boolean;
  lastHumanPointer?: { x: number; y: number };
}

/**
 * Code-enforced safety controller for Miki v6 computer-use:
 * - Global Esc x2 within 1,000ms immediately aborts active and queued actions.
 * - Human pointer movement exceeding deadband (default 12px) pauses synthetic injection.
 * - 3-class permission policy avoids blocking read-only tools while locking destructive actions.
 */
export class ComputerSafetyGate {
  private readonly escapeWindowMs: number;
  private readonly deadbandPx: number;
  private state: KillSwitchState = {
    aborted: false,
    lastEscapeAtMs: -Infinity,
    pausedByUser: false,
  };

  constructor(options: { escapeWindowMs?: number; deadbandPx?: number } = {}) {
    this.escapeWindowMs = options.escapeWindowMs ?? 1_000;
    this.deadbandPx = options.deadbandPx ?? 12;
  }

  /** Record an Escape key press. Returns true when Esc x2 kill-switch triggers. */
  recordEscape(nowMs: number = Date.now()): boolean {
    if (nowMs - this.state.lastEscapeAtMs <= this.escapeWindowMs) {
      this.state.aborted = true;
      this.state.reason = "kill_switch_esc_double_tap";
      this.state.lastEscapeAtMs = -Infinity;
      return true;
    }
    this.state.lastEscapeAtMs = nowMs;
    return false;
  }

  /** Record human pointer movement. Pauses agent injection if displacement exceeds deadbandPx. */
  recordHumanPointerMove(x: number, y: number): boolean {
    if (!this.state.lastHumanPointer) {
      this.state.lastHumanPointer = { x, y };
      return false;
    }
    const dx = x - this.state.lastHumanPointer.x;
    const dy = y - this.state.lastHumanPointer.y;
    this.state.lastHumanPointer = { x, y };
    if (Math.hypot(dx, dy) > this.deadbandPx) {
      this.state.pausedByUser = true;
      return true;
    }
    return false;
  }

  /** Clear abort/pause flags when a new explicit user turn starts. */
  resetForNewRun(): void {
    this.state.aborted = false;
    this.state.reason = undefined;
    this.state.pausedByUser = false;
    this.state.lastEscapeAtMs = 0;
  }

  /** Resume after human takeover pause. */
  resume(): void {
    this.state.pausedByUser = false;
  }

  getState(): Readonly<KillSwitchState> {
    return { ...this.state };
  }

  assertCanAct(): void {
    if (this.state.aborted) {
      throw new Error(`Computer-use run aborted by safety kill-switch (${this.state.reason ?? "aborted"}).`);
    }
    if (this.state.pausedByUser) {
      throw new Error("Computer-use paused because human mouse/keyboard takeover was detected.");
    }
  }
}

/** Check whether a window title or process name should be excluded from capture/serialization. */
export function isSensitiveWindow(title?: string, processName?: string): boolean {
  const combined = `${title ?? ""} ${processName ?? ""}`.trim();
  if (!combined) return false;
  return SENSITIVE_WINDOW_PATTERN.test(combined);
}

/** 3-class permission classifier replacing the coarse require_confirm_computer_use boolean. */
export function classifyComputerAction(
  toolName: string,
  args: Record<string, unknown> = {},
): PermissionClass {
  if (READ_ONLY_TOOLS.has(toolName)) return "allow";
  if (toolName === "computer_terminate_app") return "physical_confirm";

  const targetText = [
    args.name,
    args.text,
    args.window_title,
    args.command,
  ]
    .filter((v): v is string => typeof v === "string" && v.length > 0)
    .join(" ");

  if (DESTRUCTIVE_ACTION_PATTERN.test(targetText)) return "physical_confirm";
  if (args.sensitive === true) return "physical_confirm";
  if (isSensitiveWindow(typeof args.window_title === "string" ? args.window_title : undefined, typeof args.process_name === "string" ? args.process_name : undefined)) {
    return "physical_confirm";
  }
  return "auto_bounded";
}
