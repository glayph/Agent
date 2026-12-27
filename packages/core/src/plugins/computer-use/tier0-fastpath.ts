import type { BrowserProfileInfo } from "./profile-picker.js";

export type Tier0Command =
  | { kind: "scroll"; direction: "up" | "down" | "left" | "right"; amount: number }
  | { kind: "hotkey"; keys: string }
  | { kind: "open_url"; browser: BrowserProfileInfo["browser"]; url: string; preferredProfile?: string }
  | { kind: "stop" }
  | { kind: "again" };

const SCROLL_PATTERN = /^\s*scroll\s+(up|down|left|right)(?:\s+(\d{1,2}))?\s*$/i;
const YOUTUBE_SEARCH_PATTERN =
  /^\s*(?:open\s+(chrome|edge|brave|chromium|browser)\s+(?:and\s+)?(?:go\s+to\s+)?youtube\s+(?:and\s+)?search\s+(?:for\s+)?|youtube\s+search\s+(?:for\s+)?|search\s+youtube\s+(?:for\s+)?)(.+)$/i;
const DIRECT_URL_PATTERN =
  /^\s*(?:open|go\s+to)\s+(?:(chrome|edge|brave|chromium|browser)\s+)?(https?:\/\/\S+)\s*$/i;

function normalizeBrowserToken(token?: string): BrowserProfileInfo["browser"] {
  const t = (token ?? "").toLowerCase();
  if (t === "edge" || t === "brave" || t === "chromium") return t;
  return "chrome";
}

/**
 * Deterministic zero-LLM Tier 0 command grammar (<5ms routing, 0 vision tokens).
 * Handles common navigation, scrolling, tab hotkeys, and direct YouTube/URL launches.
 */
export function parseTier0Command(input: string, platform: NodeJS.Platform = process.platform): Tier0Command | undefined {
  const trimmed = input.trim();
  if (!trimmed) return undefined;
  const lower = trimmed.toLowerCase();
  const mod = platform === "darwin" ? "cmd" : "ctrl";

  if (lower === "stop" || lower === "abort" || lower === "cancel") return { kind: "stop" };
  if (lower === "again" || lower === "repeat") return { kind: "again" };
  if (lower === "next tab") return { kind: "hotkey", keys: `${mod}+tab` };
  if (lower === "prev tab" || lower === "previous tab") return { kind: "hotkey", keys: `${mod}+shift+tab` };
  if (lower === "close tab") return { kind: "hotkey", keys: `${mod}+w` };
  if (lower === "new tab") return { kind: "hotkey", keys: `${mod}+t` };
  if (lower === "refresh" || lower === "reload") return { kind: "hotkey", keys: `${mod}+r` };
  if (lower === "back") return { kind: "hotkey", keys: platform === "darwin" ? "cmd+[" : "alt+left" };
  if (lower === "forward") return { kind: "hotkey", keys: platform === "darwin" ? "cmd+]" : "alt+right" };

  const scrollMatch = trimmed.match(SCROLL_PATTERN);
  if (scrollMatch) {
    const direction = scrollMatch[1].toLowerCase() as "up" | "down" | "left" | "right";
    const amount = Math.min(100, Math.max(1, Number(scrollMatch[2] || 5)));
    return { kind: "scroll", direction, amount };
  }

  const ytMatch = trimmed.match(YOUTUBE_SEARCH_PATTERN);
  if (ytMatch) {
    const rawQuery = ytMatch[2].replace(/[.!?]+$/, "").trim();
    if (rawQuery) {
      return {
        kind: "open_url",
        browser: normalizeBrowserToken(ytMatch[1]),
        url: `https://www.youtube.com/results?search_query=${encodeURIComponent(rawQuery)}`,
      };
    }
  }

  const urlMatch = trimmed.match(DIRECT_URL_PATTERN);
  if (urlMatch) {
    return {
      kind: "open_url",
      browser: normalizeBrowserToken(urlMatch[1]),
      url: urlMatch[2],
    };
  }

  return undefined;
}
