/**
 * Miki v6 Fast Computer-Use Runtime
 *
 * Replaces the legacy 2,627-line cold-spawn PowerShell/JXA/AT-SPI runtime with:
 * 1. Tier 0 deterministic local fast-path + explicit browser binary/profile launching
 *    (bypasses "Who's using Chrome?" multi-account pickers cleanly).
 * 2. Persistent cross-platform Rust JSON-RPC 2.0 native daemon (`miki-desk`) with
 *    auto-restart and frame-diff/downscaled screenshot capture.
 * 3. Code-enforced safety gate (Esc x2 kill-switch, mouse takeover deadband,
 *    3-class permission classification, sensitive-window exclusion).
 * 4. All verified Miki v5 bugs fixed (cross-platform hotkey, unified list_windows,
 *    safe terminate_app PID guards, no corrupted grid.ts PNG mutator).
 */
import { markPoint } from "./screen-marker.js";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

import {
  detectAccountOrProfilePicker,
  listInstalledBrowserProfiles,
  parseBrowserLocalState,
  resolveBrowserBinary,
  resolveBrowserProfileDirectory,
  type BrowserProfileInfo,
} from "./profile-picker.js";
import {
  ComputerSafetyGate,
  classifyComputerAction,
  isSensitiveWindow,
} from "./safety-gate.js";
import { parseTier0Command } from "./tier0-fastpath.js";
import os from "node:os";
import { WIN_DESK_SCRIPT } from "./win-desk-script.js";
import { LiveStreamBridge, type LiveStreamConfig, type RawFrameInput } from "./live-stream-bridge.js";

export {
  detectAccountOrProfilePicker,
  listInstalledBrowserProfiles,
  parseBrowserLocalState,
  resolveBrowserBinary,
  resolveBrowserProfileDirectory,
  ComputerSafetyGate,
  classifyComputerAction,
  isSensitiveWindow,
  parseTier0Command,
};

export const COMPUTER_TYPE_MAX_CHARS = 4_000;

export interface ComputerResult<T = unknown> {
  ok: boolean;
  message?: string;
  data?: T;
  tier?: 0 | 1 | 2;
  elapsedMs?: number;
}

export interface ComputerElementLocator {
  elementId: string;
  name?: string;
  automationId?: string;
  controlType?: string;
  windowTitle?: string;
  processName?: string;
  windowHandle?: number;
}

/** Validate finite screen coordinates before injection. */
export function requireScreenCoordinate(value: unknown, label = "coordinate"): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num < -32_768 || num > 32_768) {
    throw new Error(`Invalid screen ${label}: expected a finite virtual-desktop number.`);
  }
  return Math.round(num);
}

/** Escape literal text for Windows SendKeys compatibility helper. */
export function escapeTextForSendKeys(text: string): string {
  const truncated = text.slice(0, COMPUTER_TYPE_MAX_CHARS);
  return truncated
    .replace(/([+^%~(){}[\]])/g, "{$1}")
    .replace(/\r?\n/g, "{ENTER}");
}

/** Normalize hotkey strings for Windows SendKeys (ONLY called on win32). */
export function normalizeHotkeyForSendKeys(keys: string): string {
  const parts = keys.split("+").map((p) => p.trim().toLowerCase()).filter(Boolean);
  if (parts.length === 0) throw new Error("Hotkey cannot be empty.");
  const mods: string[] = [];
  const mainKeys: string[] = [];
  for (const part of parts) {
    if (part === "win" || part === "windows" || part === "meta" || part === "cmd" || part === "command") {
      throw new Error("Windows/meta key shortcuts are not supported by SendKeys.");
    }
    if (part === "ctrl" || part === "control") mods.push("^");
    else if (part === "alt") mods.push("%");
    else if (part === "shift") mods.push("+");
    else if (part === "enter" || part === "return") mainKeys.push("{ENTER}");
    else if (part === "tab") mainKeys.push("{TAB}");
    else if (part === "esc" || part === "escape") mainKeys.push("{ESC}");
    else if (part === "left") mainKeys.push("{LEFT}");
    else if (part === "right") mainKeys.push("{RIGHT}");
    else if (part === "up") mainKeys.push("{UP}");
    else if (part === "down") mainKeys.push("{DOWN}");
    else mainKeys.push(part.length === 1 ? part : `{${part.toUpperCase()}}`);
  }
  return `${mods.join("")}${mainKeys.join("")}`;
}

/** Normalize hotkey strings for Linux xdotool (supports Super/Meta). */
export function normalizeHotkeyForXdotool(keys: string): string {
  const map: Record<string, string> = {
    ctrl: "ctrl", control: "ctrl", alt: "alt", shift: "shift",
    meta: "super", super: "super", win: "super", windows: "super", cmd: "super",
    enter: "Return", return: "Return", esc: "Escape", escape: "Escape",
    tab: "Tab", space: "space", backspace: "BackSpace", delete: "Delete",
    left: "Left", right: "Right", up: "Up", down: "Down",
  };
  return keys
    .split("+")
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean)
    .map((p) => map[p] ?? p)
    .join("+");
}

/** Helper kept for compatibility with desktop launcher discovery tests. */
export function parseDesktopApplication(content: string): { name?: string; exec?: string; noDisplay?: boolean } {
  const lines = content.split(/\r?\n/);
  let inDesktopEntry = false;
  let name: string | undefined;
  let exec: string | undefined;
  let noDisplay = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith("[")) {
      inDesktopEntry = trimmed === "[Desktop Entry]";
      continue;
    }
    if (!inDesktopEntry) continue;
    if (trimmed.startsWith("Name=") && !name) name = trimmed.slice(5).trim();
    else if (trimmed.startsWith("Exec=") && !exec) exec = trimmed.slice(5).trim();
    else if (trimmed.startsWith("NoDisplay=")) noDisplay = trimmed.slice(10).trim().toLowerCase() === "true";
  }
  return { name, exec, noDisplay };
}

export function linuxX11UnavailableReason(env: NodeJS.ProcessEnv = process.env): string | undefined {
  if (env.WAYLAND_DISPLAY && !env.DISPLAY) {
    return "Wayland-only session detected (no DISPLAY set). X11 coordinate actions require XWayland or XDG RemoteDesktop portal.";
  }
  if (!env.DISPLAY) return "DISPLAY environment variable is not set.";
  return undefined;
}

interface PendingRpc {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

/** miki-desk is only a scaffold, so Windows uses the PowerShell backend unless a binary is named explicitly. */
function usesBuiltInWindowsDesk(): boolean {
  return process.platform === "win32" && !process.env.MIKI_DESK_BIN;
}

class PersistentSidecarClient {
  private proc: ChildProcessWithoutNullStreams | undefined;
  private nextId = 1;
  private pending = new Map<number, PendingRpc>();
  private closing = false;

  private getSidecarPath(): string {
    if (process.env.MIKI_DESK_BIN) return process.env.MIKI_DESK_BIN;
    const binName = process.platform === "win32" ? "miki-desk.exe" : "miki-desk";
    const candidates = [
      path.resolve(path.dirname(fileURLToPath(import.meta.url)), `../../../../desk-rs/target/release/${binName}`),
      path.resolve(process.cwd(), `packages/desk-rs/target/release/${binName}`),
      path.resolve(path.dirname(fileURLToPath(import.meta.url)), `../bin/${binName}`),
      binName,
    ];
    for (const candidate of candidates) {
      if (candidate !== binName && fs.existsSync(candidate)) return candidate;
    }
    return binName;
  }

  get running(): boolean {
    return Boolean(this.proc && this.proc.exitCode === null);
  }

  private onSafetyNotification?: (params: Record<string, unknown>) => void;
  private onFrameNotification?: (params: Record<string, unknown>) => void;

  setSafetyHandler(handler: (params: Record<string, unknown>) => void): void {
    this.onSafetyNotification = handler;
  }

  setFrameHandler(handler: (params: Record<string, unknown>) => void): void {
    this.onFrameNotification = handler;
  }

  private spawnSidecar(): ChildProcessWithoutNullStreams {
    if (!usesBuiltInWindowsDesk()) return spawn(this.getSidecarPath(), [], { stdio: ["pipe", "pipe", "pipe"] });
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "miki-desk-"));
    const script = path.join(dir, "win-desk.ps1");
    fs.writeFileSync(script, WIN_DESK_SCRIPT, "utf8");
    return spawn(
      "powershell.exe",
      ["-NoLogo", "-NoProfile", "-NonInteractive", "-STA", "-ExecutionPolicy", "Bypass", "-File", script],
      { stdio: ["pipe", "pipe", "pipe"], windowsHide: true },
    );
  }

  private ensureStarted(): ChildProcessWithoutNullStreams {
    if (this.proc && !this.proc.killed && this.proc.exitCode === null) return this.proc;
    this.closing = false;
    const proc = this.spawnSidecar();
    let stderrTail = "";
    const rl = readline.createInterface({ input: proc.stdout });

    rl.on("line", (line) => {
      let msg: { id?: number; result?: unknown; error?: { message?: string } };
      try {
        msg = JSON.parse(line);
      } catch {
        return;
      }
      if (typeof msg.id !== "number") {
        const notif = msg as { method?: string; params?: Record<string, unknown> };
        if (notif.method === "safety.triggered" && notif.params && this.onSafetyNotification) {
          this.onSafetyNotification(notif.params);
        } else if (notif.method === "screen.frame" && notif.params && this.onFrameNotification) {
          this.onFrameNotification(notif.params);
        }
        return;
      }
      const entry = this.pending.get(msg.id);
      if (!entry) return;
      this.pending.delete(msg.id);
      clearTimeout(entry.timer);
      if (msg.error) entry.reject(new Error(msg.error.message || "Sidecar RPC failed."));
      else entry.resolve(msg.result);
    });

    const failAll = (reason: string) => {
      for (const [id, entry] of this.pending) {
        clearTimeout(entry.timer);
        entry.reject(new Error(reason));
        this.pending.delete(id);
      }
    };

    proc.on("exit", (code) => {
      this.proc = undefined;
      if (!this.closing) failAll(`Sidecar exited unexpectedly (code ${code ?? "unknown"}). ${stderrTail}`.trim());
    });
    proc.stdin.on("error", (err) => {
      failAll(`Sidecar stdin error: ${err.message}`);
    });
    proc.stderr.on("data", (chunk) => {
      stderrTail = (stderrTail + String(chunk)).slice(-600);
    });
    proc.on("error", (err) => {
      this.proc = undefined;
      failAll(`Sidecar error: ${err.message}`);
    });

    this.proc = proc;
    return proc;
  }

  async call<T = Record<string, unknown>>(method: string, params: Record<string, unknown> = {}, timeoutMs = 15_000): Promise<T> {
    const proc = this.ensureStarted();
    const id = this.nextId++;
    const payload = JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n";

    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Sidecar RPC '${method}' timed out after ${timeoutMs}ms.`));
      }, timeoutMs);
      timer.unref?.();
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
      proc.stdin.write(payload);
    });
  }

  close(): void {
    this.closing = true;
    if (this.proc && !this.proc.killed) {
      try {
        this.proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: this.nextId++, method: "shutdown", params: {} }) + "\n");
      } catch {
        // Ignore broken pipe during shutdown.
      }
      this.proc.kill("SIGTERM");
    }
    this.proc = undefined;
  }
}

export type ComputerInputAction =
  | "launch" | "focus" | "click" | "move" | "drag" | "scroll" | "type" | "hotkey" | "invoke" | "set_text";

interface ForegroundWindow {
  handle?: number;
  title?: string;
  process?: string;
}

export class ComputerAgent {
  /** How long the screen is given to react before it is captured again. */
  settleMs = { launch: 1_500, input: 500 };
  /** The last screen handed back to the model: what it is acting on. */
  private view?: { handle?: number; image?: string; args: Record<string, unknown> };
  private readonly sidecar = new PersistentSidecarClient();
  private readonly safety = new ComputerSafetyGate();
  private readonly elementCache = new Map<string, ComputerElementLocator>();
  private lastCommand: { method: string; args: Record<string, unknown> } | undefined;
  private lastFrame: { frameId?: string; monitorId: string | null; originX: number; originY: number; scale: number; width?: number; height?: number } | undefined;
  private readonly streamBridge: LiveStreamBridge;

  constructor() {
    this.streamBridge = new LiveStreamBridge({
      targetFps: 2,
      maxWidth: 1280,
      diffThreshold: 0.015,
      pullFrame: async (opts) => {
        const res = JSON.parse(await this.screenshot({ max_width: opts.maxWidth, skip_if_unchanged: opts.skipIfUnchanged, ...(this.lastFrame?.monitorId ? { monitor_id: this.lastFrame.monitorId } : {}) })) as { ok: boolean; data?: RawFrameInput };
        return res.ok ? (res.data ?? null) : null;
      },
    });
    this.sidecar.setFrameHandler((params) => {
      this.streamBridge.ingestFrame(params as RawFrameInput, true);
    });
    this.sidecar.setSafetyHandler((params) => {
      const state = String(params.state ?? params.action ?? "");
      if (state === "killed" || state === "stopped") this.streamBridge.stop({ clearBuffer: true });
      else this.streamBridge.pause();
    });
  }

  startLiveStream(config?: Partial<Pick<LiveStreamConfig, "targetFps" | "maxWidth" | "diffThreshold">>): void {
    if (typeof config?.targetFps === "number") this.streamBridge.setTargetFps(config.targetFps);
    this.streamBridge.start();
  }

  pauseLiveStream(): void {
    this.streamBridge.pause();
  }

  stopLiveStream(): void {
    this.streamBridge.stop({ clearBuffer: true });
  }

  getLiveStream(): LiveStreamBridge {
    return this.streamBridge;
  }

  private ok<T>(data: T, extra: Partial<ComputerResult<T>> = {}): string {
    return JSON.stringify({ ok: true, data, ...extra });
  }

  private fail(message: string): string {
    return JSON.stringify({ ok: false, message });
  }

  private rememberElement(el: Record<string, unknown>): void {
    const id = typeof el.element_id === "string" ? el.element_id : undefined;
    if (!id) return;
    this.elementCache.set(id, {
      elementId: id,
      name: typeof el.name === "string" ? el.name : undefined,
      controlType: typeof el.control_type === "string" ? el.control_type : undefined,
      windowTitle: typeof el.window_title === "string" ? el.window_title : undefined,
      processName: typeof el.process_name === "string" ? el.process_name : undefined,
      windowHandle: typeof el.window_handle === "number" ? el.window_handle : undefined,
    });
  }

  locatorFromArgs(args: Record<string, unknown>): ComputerElementLocator {
    const id = typeof args.element_id === "string" ? args.element_id : undefined;
    if (id) {
      const cached = this.elementCache.get(id);
      if (!cached) {
        throw new Error(`Unknown or stale element_id '${id}'. Call computer_observe first.`);
      }
      return cached;
    }
    return {
      elementId: "",
      name: typeof args.name === "string" ? args.name : undefined,
      automationId: typeof args.automation_id === "string" ? args.automation_id : undefined,
      controlType: typeof args.control_type === "string" ? args.control_type : undefined,
      windowTitle: typeof args.window_title === "string" ? args.window_title : undefined,
      processName: typeof args.process_name === "string" ? args.process_name : undefined,
      windowHandle: typeof args.window_handle === "number" ? args.window_handle : undefined,
    };
  }

  async reconcileAfterCrash(): Promise<string> {
    this.streamBridge.pause();
    this.elementCache.clear();
    this.lastFrame = undefined;
    this.sidecar.close();
    let health: Record<string, unknown> | undefined;
    try {
      health = await this.sidecar.call("health", {}, 20_000);
    } catch {
      health = undefined;
    }
    return this.ok({
      action: "reconcile",
      reconciledAt: new Date().toISOString(),
      sidecarHealthy: Boolean(health?.ok),
    });
  }

  /** A new message from the person at this computer lifts an earlier Esc x2 stop. */
  async resumeAfterStop(): Promise<void> {
    this.safety.resetForNewRun();
    if (usesBuiltInWindowsDesk() && this.sidecar.running) await this.sidecar.call("safety.resume").catch(() => undefined);
  }

  getSafetyGate(): ComputerSafetyGate {
    return this.safety;
  }

  async listBrowserProfiles(args: Record<string, unknown> = {}): Promise<string> {
    const requested = typeof args.browser === "string" ? args.browser.toLowerCase() : "all";
    const browsers: BrowserProfileInfo["browser"][] =
      requested === "chrome" || requested === "edge" || requested === "brave" || requested === "chromium"
        ? [requested]
        : ["chrome", "edge", "brave", "chromium"];
    const profiles = browsers.flatMap((b) => listInstalledBrowserProfiles(b));
    return this.ok({ profiles, count: profiles.length }, { tier: 0 });
  }

  async getCapabilities(_args: Record<string, unknown> = {}): Promise<string> {
    let sidecarHealth: Record<string, unknown> | undefined;
    try {
      sidecarHealth = await this.sidecar.call("health", {}, 20_000);
    } catch {
      sidecarHealth = undefined;
    }
    const chromePath = resolveBrowserBinary("chrome");
    return this.ok({
      engine: "miki-v6-fast-computer-use",
      platform: process.platform,
      persistentSidecar: Boolean(sidecarHealth?.ok),
      chromeBinary: chromePath ?? null,
      chromeProfilesDetected: listInstalledBrowserProfiles("chrome").length,
      waylandOnly: Boolean(sidecarHealth?.wayland_only),
      actions: {
        listApplications: true,
        listWindows: true,
        listBrowserProfiles: true,
        observe: true,
        focus: true,
        screenshot: true,
        invoke: true,
        setText: true,
        hotkey: true,
        clipboard: true,
        launch: true,
        launchUrlWithProfile: true,
        verify: true,
        clickAt: true,
        drag: true,
        scroll: true,
        move: process.platform !== "darwin",
        type: true,
        wait: true,
        listDisplays: true,
        terminateApp: true,
      },
      safety: {
        escDoubleTapKillSwitch: usesBuiltInWindowsDesk(),
        mouseTakeoverDeadbandPx: 12,
        permissionModel: "3-class (allow / auto_bounded / physical_confirm)",
      },
    });
  }

  async listWindows(_args: Record<string, unknown> = {}): Promise<string> {
    try {
      const res = await this.sidecar.call<{ windows: unknown[]; count: number }>("list_windows");
      return this.ok(res, { tier: 2 });
    } catch (err) {
      return this.fail(err instanceof Error ? err.message : String(err));
    }
  }

  async observe(args: Record<string, unknown> = {}, _signal?: AbortSignal): Promise<string> {
    const start = Date.now();
    try {
      const res = await this.sidecar.call<{ elements?: Array<Record<string, unknown>>; count?: number; window_title?: string }>("observe", args);
      const elements = Array.isArray(res.elements) ? res.elements : [];
      this.elementCache.clear();
      for (const el of elements) this.rememberElement(el);

      const picker = detectAccountOrProfilePicker(
        String(args.window_title ?? res.window_title ?? ""),
        elements,
      );
      return this.ok(
        { ...res, elements, count: elements.length, ...(picker.isPicker ? { profilePicker: picker } : {}) },
        { tier: 2, elapsedMs: Date.now() - start },
      );
    } catch (err) {
      return this.fail(err instanceof Error ? err.message : String(err));
    }
  }

  async launch(args: Record<string, unknown> = {}): Promise<string> {
    const start = Date.now();
    try {
      this.safety.assertCanAct();
      const rawUrl = typeof args.url === "string" && args.url.trim() ? args.url.trim() : undefined;
      if (rawUrl) {
        let parsedUrl: URL;
        try {
          parsedUrl = new URL(rawUrl);
        } catch {
          return this.fail(`Invalid URL: '${rawUrl}'.`);
        }
        if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
          return this.fail(`Refusing to launch non-HTTP(S) URL protocol '${parsedUrl.protocol}'.`);
        }
      }
      const appId = typeof args.application_id === "string" ? args.application_id.trim() : "";
      const appName = typeof args.application_name === "string" ? args.application_name.trim() : appId;
      const lowerApp = appName.toLowerCase();
      const reuseExisting = args.reuse_existing !== false && args.force_new_window !== true;
      if (reuseExisting && (appName || rawUrl || args.window_title || args.process_name || args.window_handle)) {
        try {
          const listRes = await this.sidecar.call<{ windows?: Array<Record<string, unknown>> }>("list_windows", {}, 5_000);
          const wins = Array.isArray(listRes.windows) ? listRes.windows : [];
          const urlHint = rawUrl ? new URL(rawUrl).hostname.replace(/^www\./, "").split(".")[0] : "";
          const wantedHandle = typeof args.window_handle === "number" ? args.window_handle : undefined;
          const wantedTitle = String(args.window_title ?? urlHint ?? "").trim().toLowerCase();
          const wantedProc = String(args.process_name ?? (lowerApp && !rawUrl ? lowerApp : "")).replace(/\.exe$/i, "").trim().toLowerCase();
          const matched = wins
            .filter((w) => {
              if (wantedHandle !== undefined && w.window_handle === wantedHandle) return true;
              const title = String(w.title ?? "").toLowerCase();
              const proc = String(w.process_name ?? "").replace(/\.exe$/i, "").toLowerCase();
              if (wantedTitle && wantedProc) return title.includes(wantedTitle) && proc.includes(wantedProc);
              if (wantedTitle) return title.includes(wantedTitle);
              if (wantedProc) return proc === wantedProc;
              return false;
            })
            .sort((a, b) => Number(Boolean(b.is_foreground)) - Number(Boolean(a.is_foreground)) || Number(!b.is_minimized) - Number(!a.is_minimized))[0];
          if (matched && typeof matched.window_handle === "number") {
            await this.sidecar.call("focus", { window_handle: matched.window_handle }, 5_000);
            return this.ok({ reused: true, launched: false, window: matched }, { tier: 1, elapsedMs: Date.now() - start });
          }
        } catch { /* fall through to normal launch when window listing is unavailable */ }
      }
      const requestedBrowser: BrowserProfileInfo["browser"] | undefined =
        lowerApp.includes("edge") ? "edge"
          : lowerApp.includes("brave") ? "brave"
            : lowerApp.includes("chromium") ? "chromium"
              : (lowerApp.includes("chrome") || lowerApp.includes("browser") || Boolean(rawUrl)) ? "chrome"
                : undefined;

      // Tier 0 Fast-Path: launch browser explicitly with --profile-directory and direct URL
      if (requestedBrowser) {
        const binary = resolveBrowserBinary(requestedBrowser);
        const profiles = listInstalledBrowserProfiles(requestedBrowser);
        const preferred =
          typeof args.profile_directory === "string" ? args.profile_directory
            : typeof args.browser_profile === "string" ? args.browser_profile
              : undefined;
        const chosenProfile = resolveBrowserProfileDirectory(profiles, preferred);
        const launchArgs: string[] = [];
        if (chosenProfile) launchArgs.push(`--profile-directory=${chosenProfile.directory}`);
        if (rawUrl) launchArgs.push(rawUrl);

        if (binary) {
          const child = spawn(binary, launchArgs, { detached: true, stdio: "ignore" });
          child.unref();
          return this.ok(
            {
              launched: true,
              browser: requestedBrowser,
              binary,
              profileDirectory: chosenProfile?.directory ?? null,
              profileName: chosenProfile?.name ?? null,
              profileEmail: chosenProfile?.userName ?? null,
              url: rawUrl ?? null,
              skippedAccountPicker: Boolean(chosenProfile),
            },
            { tier: 0, elapsedMs: Date.now() - start },
          );
        }
      }

      if (typeof args.command === "string" && args.command.trim()) {
        const cmdArgs = Array.isArray(args.args) ? args.args.map(String) : [];
        const child = spawn(args.command.trim(), cmdArgs, {
          cwd: typeof args.working_dir === "string" ? args.working_dir : undefined,
          detached: true,
          stdio: "ignore",
        });
        child.unref();
        return this.ok({ launched: true, command: args.command.trim(), args: cmdArgs }, { tier: 0, elapsedMs: Date.now() - start });
      }

      if (appName && usesBuiltInWindowsDesk()) {
        return this.ok(await this.sidecar.call("launch", { name: appName, ...(args.force_new_window === true ? { force_new_window: true } : {}) }, 20_000), { tier: 1, elapsedMs: Date.now() - start });
      }

      return this.fail(`Could not resolve executable for '${appName || "unknown"}'. Pass command or a supported browser name.`);
    } catch (err) {
      return this.fail(err instanceof Error ? err.message : String(err));
    }
  }

  async screenshot(args: Record<string, unknown> = {}): Promise<string> {
    const start = Date.now();
    try {
      const params: Record<string, unknown> = {
        max_width: typeof args.max_width === "number" ? args.max_width : 1280,
        skip_if_unchanged: Boolean(args.skip_if_unchanged),
      };
      if (typeof args.monitor_id === "string" && args.monitor_id.trim()) {
        params.monitor_id = args.monitor_id.trim();
      }
      if (args.active_window_monitor !== undefined) {
        params.active_window_monitor = Boolean(args.active_window_monitor);
      }
      const res = await this.sidecar.call<{
        frame_id?: string;
        monitor_id?: string | null;
        origin_x?: number;
        origin_y?: number;
        scale?: number;
        screenshot?: string;
        data_b64?: string;
        width?: number;
        height?: number;
        unchanged?: boolean;
        changed?: boolean;
        bytes?: number;
      }>("screenshot", params, 15_000);
      if (typeof res.origin_x === "number" && typeof res.origin_y === "number" && typeof res.scale === "number") {
        this.lastFrame = {
          frameId: res.frame_id,
          monitorId: res.monitor_id ?? null,
          originX: res.origin_x,
          originY: res.origin_y,
          scale: res.scale,
          width: res.width,
          height: res.height,
        };
      }
      const handle = (await this.foregroundWindow()).handle;
      const viewArgs = Object.fromEntries(["max_width", "monitor_id", "active_window_monitor"].filter((key) => args[key] !== undefined).map((key) => [key, args[key]]));
      this.view = { ...(handle !== undefined ? { handle } : {}), ...(typeof res.screenshot === "string" ? { image: res.screenshot } : { image: this.view?.image }), args: viewArgs };
      return this.ok(res, { tier: 2, elapsedMs: Date.now() - start });
    } catch (err) {
      return this.fail(err instanceof Error ? err.message : String(err));
    }
  }

  async hotkey(args: Record<string, unknown> = {}): Promise<string> {
    try {
      this.safety.assertCanAct();
      const keys = typeof args.keys === "string" ? args.keys.trim() : "";
      if (!keys) return this.fail("keys is required.");
      // Fixed Miki v5 bug: only run Windows SendKeys normalizer on win32!
      const normalizedKeys =
        process.platform === "win32" && !usesBuiltInWindowsDesk()
          ? normalizeHotkeyForSendKeys(keys)
          : process.platform === "linux"
            ? normalizeHotkeyForXdotool(keys)
            : keys;
      const res = await this.sidecar.call("hotkey", { ...args, keys: normalizedKeys });
      this.lastCommand = { method: "hotkey", args: { ...args, keys } };
      return this.ok(res, { tier: 2 });
    } catch (err) {
      return this.fail(err instanceof Error ? err.message : String(err));
    }
  }

  async clickAt(args: Record<string, unknown> = {}): Promise<string> {
    try {
      this.safety.assertCanAct();
      const x = requireScreenCoordinate(args.x, "x");
      const y = requireScreenCoordinate(args.y, "y");
      const res = await this.sidecar.call("click_at", { ...args, x, y });
      this.lastCommand = { method: "clickAt", args: { ...args, x, y } };
      return this.ok(res, { tier: 2 });
    } catch (err) {
      return this.fail(err instanceof Error ? err.message : String(err));
    }
  }

  async focus(args: Record<string, unknown> = {}): Promise<string> {
    try {
      this.safety.assertCanAct();
      return this.ok(await this.sidecar.call("focus", args), { tier: 2 });
    } catch (err) {
      return this.fail(err instanceof Error ? err.message : String(err));
    }
  }

  async invoke(args: Record<string, unknown> = {}): Promise<string> {
    try {
      this.safety.assertCanAct();
      const locator = this.locatorFromArgs(args);
      return this.ok(await this.sidecar.call("invoke", { ...args, ...locator }), { tier: 2 });
    } catch (err) {
      return this.fail(err instanceof Error ? err.message : String(err));
    }
  }

  async setText(args: Record<string, unknown> = {}): Promise<string> {
    try {
      this.safety.assertCanAct();
      const locator = this.locatorFromArgs(args);
      return this.ok(await this.sidecar.call("set_text", { ...args, ...locator }), { tier: 2 });
    } catch (err) {
      return this.fail(err instanceof Error ? err.message : String(err));
    }
  }

  async type(args: Record<string, unknown> = {}, _signal?: AbortSignal): Promise<string> {
    try {
      this.safety.assertCanAct();
      const text = typeof args.text === "string" ? args.text.slice(0, COMPUTER_TYPE_MAX_CHARS) : "";
      if (!text) return this.fail("text is required.");
      return this.ok(await this.sidecar.call("type", { ...args, text }), { tier: 2 });
    } catch (err) {
      return this.fail(err instanceof Error ? err.message : String(err));
    }
  }

  async clipboard(args: Record<string, unknown> = {}): Promise<string> {
    try {
      this.safety.assertCanAct();
      return this.ok(await this.sidecar.call("clipboard", args), { tier: 2 });
    } catch (err) {
      return this.fail(err instanceof Error ? err.message : String(err));
    }
  }

  async drag(args: Record<string, unknown> = {}): Promise<string> {
    try {
      this.safety.assertCanAct();
      return this.ok(await this.sidecar.call("drag", args), { tier: 2 });
    } catch (err) {
      return this.fail(err instanceof Error ? err.message : String(err));
    }
  }

  async scroll(args: Record<string, unknown> = {}): Promise<string> {
    try {
      this.safety.assertCanAct();
      return this.ok(await this.sidecar.call("scroll", args), { tier: 2 });
    } catch (err) {
      return this.fail(err instanceof Error ? err.message : String(err));
    }
  }

  async move(args: Record<string, unknown> = {}): Promise<string> {
    try {
      this.safety.assertCanAct();
      return this.ok(await this.sidecar.call("move", args), { tier: 2 });
    } catch (err) {
      return this.fail(err instanceof Error ? err.message : String(err));
    }
  }

  private async foregroundWindow(): Promise<ForegroundWindow> {
    try {
      const res = await this.sidecar.call<{ windows?: Array<Record<string, unknown>>; foreground_handle?: number }>("list_windows", {}, 5_000);
      const win = (res.windows ?? []).find((w) => w.is_foreground || w.window_handle === res.foreground_handle);
      const handle = typeof res.foreground_handle === "number" ? res.foreground_handle : win?.window_handle;
      return {
        ...(typeof handle === "number" ? { handle } : {}),
        ...(win ? { title: String(win.title ?? ""), process: String(win.process_name ?? "") } : {}),
      };
    } catch {
      return {};
    }
  }

  private async capture(args: Record<string, unknown>): Promise<{ ok: boolean; data?: Record<string, unknown>; message?: string }> {
    return JSON.parse(await this.screenshot({ ...args, skip_if_unchanged: false }));
  }

  /**
   * One input action, seen on both sides. It runs only when the model has a current
   * view of the screen, and always returns the screen that resulted from it.
   * `confirmed: false` tells the engine that the action did not take effect.
   */
  async guarded(action: ComputerInputAction, args: Record<string, unknown> = {}, signal?: AbortSignal): Promise<string> {
    const run: Record<ComputerInputAction, () => Promise<string>> = {
      launch: () => this.launch(args),
      focus: () => this.focus(args),
      click: () => this.clickAt(args),
      move: () => this.move(args),
      drag: () => this.drag(args),
      scroll: () => this.scroll(args),
      type: () => this.type(args, signal),
      hotkey: () => this.hotkey(args),
      invoke: () => this.invoke(args),
      set_text: () => this.setText(args),
    };
    const before = await this.foregroundWindow();
    const viewArgs = this.view?.args ?? (typeof args.monitor_id === "string" ? { monitor_id: args.monitor_id } : {});
    // Launch and focus name their target, so a changed foreground cannot misdirect them.
    const targeted = action === "launch" || action === "focus";
    const moved = !targeted && this.view?.handle !== undefined && before.handle !== undefined && this.view.handle !== before.handle;

    if (!this.view || moved) {
      const shot = await this.capture(viewArgs);
      if (!shot.ok) return JSON.stringify({ ...shot, confirmed: false });
      return JSON.stringify({
        ok: true,
        confirmed: false,
        data: {
          ...shot.data,
          executed: false,
          action,
          foreground: before,
          reason: moved
            ? "NOT EXECUTED: another window came to the foreground since your last screenshot. Look at this screen, then decide again."
            : "NOT EXECUTED: you had not looked at the screen yet. Look at this screenshot, then issue the action again.",
        },
      });
    }

    const previousImage = this.view.image;
    const result = JSON.parse(await run[action]()) as { ok: boolean; data?: unknown; message?: string };
    const settle = action === "launch" ? this.settleMs.launch : this.settleMs.input;
    await new Promise((resolve) => setTimeout(resolve, settle));
    const shot = await this.capture(viewArgs);
    const after = await this.foregroundWindow();
    const image = typeof shot.data?.screenshot === "string" ? shot.data.screenshot : undefined;
    const point = action === "click" || action === "move"
      ? { x: Number(args.x), y: Number(args.y) }
      : action === "drag" ? { x: Number(args.to_x), y: Number(args.to_y) } : undefined;
    const marked = image && point ? markPoint(image, point.x, point.y) : undefined;

    return JSON.stringify({
      ok: shot.ok || result.ok,
      ...(result.ok && shot.ok ? {} : { confirmed: false }),
      data: {
        ...shot.data,
        ...(marked ? { screenshot: marked, marker: "The red ring shows where you acted." } : {}),
        executed: result.ok,
        action,
        ...(point ? { point } : {}),
        actionResult: result.data,
        ...(result.ok ? {} : { error: result.message }),
        ...(shot.ok ? {} : { screenshotError: shot.message }),
        foreground_before: before,
        foreground_after: after,
        window_changed: before.handle !== after.handle,
        ...(image && previousImage ? { screen_changed: image !== previousImage } : {}),
        next: "Check this screenshot: did the action do what you intended (right target, no unexpected window, menu or dialog)? If not, correct that before anything else.",
      },
    });
  }

  /** Run any waits and at most one input step, so no input is ever sent to a screen the model has not seen. */
  async actions(args: Record<string, unknown> = {}, signal?: AbortSignal): Promise<string> {
    const steps = Array.isArray(args.actions) ? (args.actions as Array<Record<string, unknown>>) : [];
    if (steps.length === 0 || steps.length > 10) return this.fail("actions must contain 1 to 10 steps.");
    const inputs = ["launch", "focus", "click", "move", "drag", "scroll", "type", "hotkey", "invoke", "set_text"];
    const monitor = typeof args.monitor_id === "string" && args.monitor_id.trim() ? { monitor_id: args.monitor_id.trim() } : {};
    let completed = 0;
    let error: string | undefined;
    for (const step of steps) {
      if (signal?.aborted) { error = "Aborted."; break; }
      const name = String(step?.action ?? "");
      if (name === "wait") {
        await this.wait(step, signal);
        completed += 1;
        continue;
      }
      if (!inputs.includes(name)) { error = `Unknown action '${name}'.`; break; }
      const result = JSON.parse(await this.guarded(name as ComputerInputAction, { ...monitor, ...step }, signal)) as { data?: Record<string, unknown> };
      if (result.data?.executed === true) completed += 1;
      return JSON.stringify({
        ...result,
        data: {
          ...result.data,
          completed,
          total: steps.length,
          ...(completed < steps.length ? { remaining: "Later steps were NOT run. Check this screenshot first, then send the next action." } : {}),
        },
      });
    }
    const shot = await this.capture(this.view?.args ?? monitor);
    return this.ok(
      { ...(shot.data ?? {}), completed, total: steps.length, ...(error ? { error } : {}), ...(shot.ok ? {} : { screenshotError: shot.message }) },
      { tier: 2 },
    );
  }

  async wait(args: Record<string, unknown> = {}, signal?: AbortSignal): Promise<string> {
    const ms = Math.min(30_000, Math.max(0, typeof args.milliseconds === "number" ? args.milliseconds : (typeof args.seconds === "number" ? args.seconds * 1_000 : 500)));
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(resolve, ms);
      signal?.addEventListener("abort", () => {
        clearTimeout(t);
        reject(new Error("Wait aborted."));
      }, { once: true });
    });
    return this.ok({ waitedMs: ms }, { tier: 0 });
  }

  async terminateApp(args: Record<string, unknown> = {}): Promise<string> {
    try {
      this.safety.assertCanAct();
      return this.ok(await this.sidecar.call("terminate_app", args), { tier: 2 });
    } catch (err) {
      return this.fail(err instanceof Error ? err.message : String(err));
    }
  }

  async listApplications(_args: Record<string, unknown> = {}): Promise<string> {
    const chrome = resolveBrowserBinary("chrome");
    const edge = resolveBrowserBinary("edge");
    const brave = resolveBrowserBinary("brave");
    const apps = [
      ...(chrome ? [{ name: "Google Chrome", id: "chrome", path: chrome }] : []),
      ...(edge ? [{ name: "Microsoft Edge", id: "edge", path: edge }] : []),
      ...(brave ? [{ name: "Brave Browser", id: "brave", path: brave }] : []),
    ];
    return this.ok({ applications: apps, count: apps.length }, { tier: 0 });
  }

  async listProcesses(_args: Record<string, unknown> = {}): Promise<string> {
    try {
      return this.ok(await this.sidecar.call("list_processes"), { tier: 2 });
    } catch (err) {
      return this.fail(err instanceof Error ? err.message : String(err));
    }
  }

  async getSystemInfo(_args: Record<string, unknown> = {}): Promise<string> {
    try {
      return this.ok(await this.sidecar.call("get_system_info"), { tier: 2 });
    } catch (err) {
      return this.fail(err instanceof Error ? err.message : String(err));
    }
  }

  async listDisplays(_args: Record<string, unknown> = {}): Promise<string> {
    try {
      return this.ok(await this.sidecar.call("list_displays"), { tier: 2 });
    } catch (err) {
      return this.fail(err instanceof Error ? err.message : String(err));
    }
  }

  async verify(args: Record<string, unknown> = {}): Promise<string> {
    const observed = JSON.parse(await this.observe(args)) as { ok: boolean; data?: { elements?: Array<{ name?: string }> } };
    if (!observed.ok) return JSON.stringify(observed);
    const haystack = (observed.data?.elements ?? []).map((e) => e.name ?? "").join("\n").toLowerCase();
    const contains = typeof args.contains === "string" ? args.contains.trim().toLowerCase() : "";
    const notContains = typeof args.not_contains === "string" ? args.not_contains.trim().toLowerCase() : "";
    const matched = (!contains || haystack.includes(contains)) && (!notContains || !haystack.includes(notContains));
    return this.ok({ verified: matched, contains: contains || null, notContains: notContains || null }, { tier: 2 });
  }

  /** Execute a deterministic Tier 0 command string without any LLM round-trip. */
  async runTier0(input: string): Promise<string | undefined> {
    const cmd = parseTier0Command(input);
    if (!cmd) return undefined;
    if (cmd.kind === "stop") {
      this.safety.recordEscape();
      this.safety.recordEscape();
      this.streamBridge.stop({ clearBuffer: true });
      this.reconcileAfterCrash();
      return this.ok({ stopped: true }, { tier: 0 });
    }
    if (cmd.kind === "again") {
      if (!this.lastCommand) return this.fail("No previous command to repeat.");
      if (this.lastCommand.method === "hotkey") return this.hotkey(this.lastCommand.args);
      if (this.lastCommand.method === "clickAt") return this.clickAt(this.lastCommand.args);
      return this.fail(`Cannot repeat '${this.lastCommand.method}'.`);
    }
    if (cmd.kind === "scroll") return this.scroll({ direction: cmd.direction, amount: cmd.amount });
    if (cmd.kind === "hotkey") return this.hotkey({ keys: cmd.keys });
    return this.launch({ application_name: cmd.browser, url: cmd.url, profile_directory: cmd.preferredProfile });
  }

  close(): void {
    this.streamBridge.stop({ clearBuffer: true });
    this.sidecar.close();
  }
}
