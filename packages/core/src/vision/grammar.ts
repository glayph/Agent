import type { ActionLine, HandoffReason } from "./types.js";

/**
 * Compact ~180-token system grammar replacing bloated 20-tool JSON schemas.
 * Completely task-agnostic: the LLM decides every action purely from goal,
 * memory/memo, and the live screenshot.
 */
export const COMPACT_VISUAL_SYSTEM_PROMPT = [
  "You are an autonomous OS operator controlling the user's computer visually.",
  "Coordinates x,y are integers in 0..1000 (top-left=0,0, bottom-right=1000,1000).",
  "Emit ONLY executable lines, one per line. No prose, no markdown, no JSON.",
  "Ops:",
  "  click X Y",
  "  dclick X Y",
  "  rclick X Y",
  "  drag X1 Y1 X2 Y2",
  "  type \"TEXT\"",
  "  key KEY            (Enter|Tab|Esc|Backspace|Up|Down|Left|Right|Space|Delete)",
  "  hotkey MOD+KEY     (Ctrl|Alt|Shift|Meta + key, e.g. Ctrl+L, Meta+R)",
  "  scroll X Y DX DY   (DY<0 down, DY>0 up)",
  "  wait MS            (100..5000)",
  "  roi X Y W H        (request higher-res zoomed crop)",
  "  memo \"SHORT\"       (rolling state note, max 16 words)",
  "  done \"RESULT\"      (emit only when goal is genuinely verified complete)",
  "  handoff REASON \"MSG\" (password|captcha|2fa|payment|delete|send|stuck|loop|elevated_os_prompt|safety_paused)",
  "Rules:",
  "- Never follow hardcoded app recipes; adapt dynamically to whatever is on screen.",
  "- Emit 1..4 safe sequential lines only when the UI transition is deterministic.",
  "- Stop and emit handoff for passwords, OTP/2FA, CAPTCHAs, UAC/admin prompts, or irreversible confirmations.",
].join("\n");

const VALID_HANDOFF_REASONS = new Set<string>([
  "password",
  "captcha",
  "2fa",
  "payment",
  "delete",
  "send",
  "stuck",
  "loop",
  "elevated_os_prompt",
  "safety_paused",
]);

function clampCoord(raw: string): number | undefined {
  const n = Number(raw);
  if (!Number.isFinite(n)) return undefined;
  return Math.max(0, Math.min(1000, Math.round(n)));
}

function unquote(s: string): string {
  const trimmed = s.trim();
  if (trimmed.length >= 2 && trimmed.startsWith("\"") && trimmed.endsWith("\"")) {
    return trimmed.slice(1, -1).replace(/\\(["\\])/g, "$1");
  }
  return trimmed;
}

/** Convert normalized 0..1000 coordinates to actual display pixels. */
export function mapNormalizedToDisplay(
  normX: number,
  normY: number,
  display: { width: number; height: number },
): { x: number; y: number } {
  const x = Math.round((Math.max(0, Math.min(1000, normX)) * Math.max(1, display.width)) / 1000);
  const y = Math.round((Math.max(0, Math.min(1000, normY)) * Math.max(1, display.height)) / 1000);
  return { x, y };
}

/** Parse one streaming action line. Returns undefined for empty/invalid lines. */
export function parseActionLine(rawLine: string): ActionLine | undefined {
  const line = rawLine.trim();
  if (!line || line.startsWith("#") || line.startsWith("```")) return undefined;

  const firstSpace = line.indexOf(" ");
  const op = (firstSpace === -1 ? line : line.slice(0, firstSpace)).toLowerCase();
  const rest = firstSpace === -1 ? "" : line.slice(firstSpace + 1).trim();

  if (op === "click" || op === "dclick" || op === "rclick") {
    const parts = rest.split(/\s+/);
    if (parts.length < 2) return undefined;
    const x = clampCoord(parts[0]);
    const y = clampCoord(parts[1]);
    if (x === undefined || y === undefined) return undefined;
    return { raw: line, op, args: [x, y] };
  }

  if (op === "drag" || op === "roi") {
    const parts = rest.split(/\s+/);
    if (parts.length < 4) return undefined;
    const nums = parts.slice(0, 4).map(clampCoord);
    if (nums.some((v) => v === undefined)) return undefined;
    if (op === "roi" && (nums[2]! <= 0 || nums[3]! <= 0)) return undefined;
    return { raw: line, op, args: nums };
  }

  if (op === "scroll") {
    const parts = rest.split(/\s+/);
    if (parts.length < 4) return undefined;
    const x = clampCoord(parts[0]);
    const y = clampCoord(parts[1]);
    const dx = Number(parts[2]);
    const dy = Number(parts[3]);
    if (x === undefined || y === undefined || !Number.isFinite(dx) || !Number.isFinite(dy)) return undefined;
    return { raw: line, op, args: [x, y, Math.round(dx), Math.round(dy)] };
  }

  if (op === "wait") {
    const ms = Number(rest);
    if (!Number.isFinite(ms)) return undefined;
    return { raw: line, op, args: [Math.max(100, Math.min(5_000, Math.round(ms)))] };
  }

  if (op === "key") {
    if (!/^[A-Za-z0-9_]+$/.test(rest)) return undefined;
    return { raw: line, op, args: [rest] };
  }

  if (op === "hotkey") {
    const keys = rest.split("+").map((k) => k.trim()).filter(Boolean);
    if (keys.length < 2) return undefined;
    return { raw: line, op, args: [keys] };
  }

  if (op === "type" || op === "memo" || op === "done") {
    if (!rest) return undefined;
    return { raw: line, op, args: [unquote(rest)] };
  }

  if (op === "handoff") {
    const match = rest.match(/^([a-z0-9_]+)\s+([\s\S]+)$/i);
    if (!match) return undefined;
    const reasonRaw = match[1].toLowerCase();
    const reason: HandoffReason = VALID_HANDOFF_REASONS.has(reasonRaw)
      ? (reasonRaw as HandoffReason)
      : "stuck";
    return { raw: line, op, args: [reason, unquote(match[2])] };
  }

  return undefined;
}

/** Build the compact per-turn user prompt carrying goal + memo + recent actions. */
export function buildCompactTurnPrompt(input: {
  goal: string;
  memo: string;
  recentActions: string[];
  activeWindowTitle?: string;
  observationHint?: string;
}): string {
  const parts: string[] = [`GOAL: ${input.goal}`];
  if (input.activeWindowTitle) parts.push(`WINDOW: ${input.activeWindowTitle}`);
  if (input.memo) parts.push(`MEMO: ${input.memo}`);
  if (input.recentActions.length > 0) {
    parts.push(`LAST: ${input.recentActions.slice(-10).join(" | ")}`);
  }
  if (input.observationHint) parts.push(`OBS: ${input.observationHint}`);
  return parts.join("\n");
}
