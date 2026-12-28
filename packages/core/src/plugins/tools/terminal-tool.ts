import { randomBytes } from "node:crypto"
import { existsSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs"
import path from "node:path"
import type { EngineTool } from "@miki/core/engine"

/**
 * The agent re-checks a running command in slices of at most this long. Short slices keep the agent responsive:
 * a message the user sends while a command runs is read at the next slice, not after minutes.
 */
const MAX_WAIT_SECONDS = 30
/** Engine-side safety margin for one slice: the tool itself never blocks longer than MAX_WAIT_SECONDS. */
// Must stay above the engine's default 60 s tool timeout, or a slice would be cut off before the command is checked.
const SLICE_TOOL_TIMEOUT_MS = Math.max(MAX_WAIT_SECONDS + 30, 120) * 1000
const MAX_OUTPUT_CHARS = 60_000

/**
 * Terminal commands are high-impact operations and require owner approval by default. The group
 * toggle in Tools remains the execution on/off switch. MIKI_TERMINAL_SAFE=true adds guard rails:
 * a best-effort blocklist, a workspace-only starting directory and an environment without secrets.
 * The workspace-only starting directory can also be switched on alone with
 * `agents.defaults.restrict_to_workspace: true`.
 *
 * These guard rails are a tripwire, not a sandbox. A pattern list cannot recognise every way to say
 * "delete everything", and the starting directory does not stop a command from changing directory.
 * To really confine the agent, run Miki as an unprivileged user inside a VM or container.
 */
export const terminalSafeMode = (): boolean => String(process.env.MIKI_TERMINAL_SAFE ?? "").toLowerCase() === "true"

/** Commands refused in safe mode. Best effort: obvious accidents, not a security boundary. */
const BLOCKED_PATTERNS: Array<{ re: RegExp; why: string }> = [
  { re: /\brm\s+(?:-{1,2}[a-z-]+\s+)*?(?:-[a-z]*r[a-z]*|--recursive)\s+(?:-{1,2}[a-z-]+\s+)*(?:\/\*?|~\/?\*?|\$HOME\/?\*?|\*)(?=[\s;&|"'`)]|$)/i, why: "recursive delete of a root/home path" },
  { re: /\bfind\s+(?:\/|~|\$HOME)(?:\s|\/)[^|;&]*(?:-delete\b|-exec\s+rm\b)/i, why: "bulk delete from a root/home path" },
  { re: /\b(?:chmod|chown)\s+-[a-z]*R[a-z]*\s+\S+\s+(?:\/|~|\$HOME)\/?(?=[\s;&|"'`)]|$)/, why: "recursive permission change of a root/home path" },
  { re: />\s*\/dev\/(?:sd|hd|vd|xvd|nvme|mmcblk)/i, why: "raw device write" },
  { re: /\b(?:base64|openssl\s+enc)\b[^;&]*\|\s*(?:sudo\s+)?(?:sh|bash|zsh|pwsh|powershell)\b/i, why: "piping decoded data into a shell" },
  { re: /\bmkfs(\.|\s)/i, why: "filesystem formatting" },
  { re: /\bdd\s+[^|;&]*\bof=\/dev\//i, why: "raw device write" },
  { re: /:\(\)\s*\{\s*:\|:&\s*\};:/, why: "fork bomb" },
  { re: /\b(shutdown|reboot|halt|poweroff)\b/i, why: "machine power control" },
  { re: /\bformat\s+[a-z]:/i, why: "drive formatting" },
  { re: /\b(curl|wget)\b[^|;&]*\|\s*(sudo\s+)?(sh|bash|zsh|pwsh|powershell)\b/i, why: "piping a download into a shell" },
]

const SECRET_ENV = /(KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|COOKIE)/i

export function blockedReason(command: string, safeModeEnabled = terminalSafeMode()): string | undefined {
  if (!safeModeEnabled) return undefined
  return BLOCKED_PATTERNS.find((item) => item.re.test(command))?.why
}

/**
 * Defaults that stop common tools from waiting for a human. The agent's stdin is already closed, but many
 * programs prompt through /dev/tty or a pager instead. Values already present in the environment win.
 */
export const NON_INTERACTIVE_ENV: Readonly<Record<string, string>> = Object.freeze({
  CI: "1",
  GIT_TERMINAL_PROMPT: "0",
  DEBIAN_FRONTEND: "noninteractive",
  PAGER: "cat",
  GIT_PAGER: "cat",
  npm_config_yes: "true",
  npm_config_fund: "false",
  npm_config_audit: "false",
})

export function sanitizedEnv(safeModeEnabled = terminalSafeMode()): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [key, value] of Object.entries(process.env)) {
    if (!safeModeEnabled || !SECRET_ENV.test(key)) env[key] = value
  }
  return { ...NON_INTERACTIVE_ENV, ...env }
}

/** Foreground commands are stopped after this long (60 s) unless the agent asks for more (or config says otherwise). */
export const DEFAULT_FOREGROUND_DEADLINE_SECONDS = 60
/** Longest deadline an agent may request for one foreground command. */
export const MAX_AGENT_DEADLINE_SECONDS = 1800
/** A command silent this long, whose last output looks like a question, is treated as waiting for input. */
export const SILENCE_PROMPT_SECONDS = 30

const INPUT_PROMPT_PATTERNS: RegExp[] = [
  /\[(?:y\/n|yes\/no)\]\s*[:?]?\s*$/i,
  /\((?:y\/n|yes\/no)\)\s*[:?]?\s*$/i,
  /\bpassword(?: for [^\n]*?)?\s*:\s*$/i,
  /\bpassphrase[^\n]*:\s*$/i,
  /\bpress (?:any key|enter|return)\b[^\n]*$/i,
  /\b(?:continue|proceed|overwrite|replace)\?\s*(?:\[[^\]\n]*\])?\s*$/i,
  /\busername(?: for [^\n]*?)?\s*:\s*$/i,
  /\benter [^\n]{0,60}:\s*$/i,
]

/** True when the end of the output reads like a prompt that expects typed input. */
export function looksLikeInputPrompt(output: string): boolean {
  const tail = output.slice(-400).replace(/\s+$/, (m) => (m.includes("\n") ? "" : m))
  return INPUT_PROMPT_PATTERNS.some((re) => re.test(tail))
}

/**
 * Deadline for one command in ms, or undefined for none.
 * - background commands have no deadline unless the agent set one;
 * - an agent-requested deadline is clamped to 1..max(1800, configured); default is 60 s;
 * - config `0` is an explicit owner opt-out ("no limit"); config unset uses the 120 s default;
 * - config > 0 replaces the default.
 */
export function resolveCommandDeadlineMs(input: { background: boolean; requestedSeconds?: unknown; configuredSeconds?: number | undefined }): number | undefined {
  const configured = input.configuredSeconds
  const cap = Math.max(MAX_AGENT_DEADLINE_SECONDS, Number.isFinite(configured) && configured! > 0 ? configured! : 0)
  const requested = Number(input.requestedSeconds)
  if (input.requestedSeconds !== undefined && Number.isFinite(requested) && requested > 0) {
    return Math.min(cap, Math.max(1, Math.floor(requested))) * 1000
  }
  if (input.background) return undefined
  if (configured === 0) return undefined
  const seconds = Number.isFinite(configured) && configured! > 0 ? Math.floor(configured!) : DEFAULT_FOREGROUND_DEADLINE_SECONDS
  return seconds * 1000
}


/** Known non-interactive coding-agent CLIs. `{P}` is replaced by a reference to the prompt environment variable. */
const CODING_AGENTS: Record<string, { bin: string; args: string }> = {
  claude: { bin: "claude", args: "-p {P}" },
  codex: { bin: "codex", args: "exec {P}" },
  gemini: { bin: "gemini", args: "-p {P}" },
}

function onPath(bin: string): boolean {
  const exts = process.platform === "win32" ? (process.env.PATHEXT || ".EXE;.CMD;.BAT").split(";") : [""]
  for (const dir of String(process.env.PATH || "").split(path.delimiter)) {
    if (!dir) continue
    for (const ext of exts) {
      try { if (statSync(path.join(dir, bin + ext)).isFile()) return true } catch { /* not here */ }
    }
  }
  return false
}

export type CodingAgentCommand = { name: string; command: string; /** Windows only: file (relative to the cwd) the prompt must be written to before the command starts. */ promptFile?: string }

/**
 * Command line for delegating to an installed coding agent.
 *
 * POSIX: the prompt travels in the MIKI_DELEGATE_PROMPT environment variable and the command expands
 * it inside double quotes, so the shell never parses it.
 * Windows: cmd.exe expands %VAR% BEFORE it parses the line, so `&` or `|` inside an expanded prompt
 * would run as commands. There the prompt is written to a file with a generated name (hex only, so it
 * needs no quoting) and the command only tells the agent to read that file. The caller writes the
 * file before starting the command and deletes it afterwards.
 *
 * MIKI_CODING_AGENT_COMMAND may hold a custom command that reads $MIKI_DELEGATE_PROMPT. On Windows
 * its author is responsible for handling %MIKI_DELEGATE_PROMPT% safely.
 */
export function resolveCodingAgent(preferred?: string, platform: NodeJS.Platform = process.platform): CodingAgentCommand | { error: string } {
  const custom = String(process.env.MIKI_CODING_AGENT_COMMAND ?? "").trim()
  if (custom && !preferred) return { name: "custom", command: custom }
  const names = preferred ? [preferred.toLowerCase()] : Object.keys(CODING_AGENTS)
  for (const name of names) {
    const spec = Object.hasOwn(CODING_AGENTS, name) ? CODING_AGENTS[name] : undefined
    if (spec && onPath(spec.bin)) {
      if (platform === "win32") {
        const promptFile = `.miki-delegate-${randomBytes(8).toString("hex")}.txt`
        const instruction = `"Read the complete task in the file ${promptFile} in the current directory and carry it out."`
        return { name, command: `${spec.bin} ${spec.args.replace("{P}", instruction)}`, promptFile }
      }
      return { name, command: `${spec.bin} ${spec.args.replace("{P}", '"$MIKI_DELEGATE_PROMPT"')}` }
    }
  }
  return { error: preferred ? `Coding agent "${preferred}" is not installed on PATH (supported: ${Object.keys(CODING_AGENTS).join(", ")}).` : `No coding agent CLI found on PATH (looked for: ${Object.keys(CODING_AGENTS).join(", ")}). Install one or set MIKI_CODING_AGENT_COMMAND.` }
}

export interface ManagedProcessOutputPort {
  total: number
  delivered: number
  takeNew(maxChars: number): { text: string; omitted: number }
  tail(maxChars: number): string
}

/** Host-owned process operations required by the terminal tools. */
export interface ManagedProcessPort {
  id: string
  command: string
  cwd: string
  pid?: number
  runId?: string
  sessionId?: string
  detached: boolean
  startedAt: number
  endedAt?: number
  status: "running" | "exited" | "killed" | "failed_to_start" | "interrupted"
  exitCode?: number | null
  signal?: string | null
  error?: string
  timedOut?: boolean
  announced: boolean
  stdoutLogPath?: string
  stderrLogPath?: string
  exitCodePath?: string
  stdoutObservedBytes: number
  stderrObservedBytes: number
  pidStartToken?: string
  stdout: ManagedProcessOutputPort
  stderr: ManagedProcessOutputPort
}

export interface ProcessManagerPort {
  start(options: {
    command: string
    cwd: string
    env: NodeJS.ProcessEnv
    runId?: string
    sessionId?: string
    detached?: boolean
    killAfterMs?: number
    onExit?: () => void
  }): ManagedProcessPort
  get(id: string): ManagedProcessPort | undefined
  list(sessionId?: string): ManagedProcessPort[]
  waitForExit(id: string, ms: number, signal?: AbortSignal): Promise<boolean>
  kill(id: string): boolean
  save(proc: ManagedProcessPort): void
}

export interface TerminalToolOptions {
  root: () => string
  /** True keeps the starting directory of commands inside the workspace. Safe mode forces it on. */
  restrictToWorkspace: () => boolean
  /** Live config switch for terminal_run and delegated coding-agent execution. */
  executionEnabled?: () => boolean
  /** Owner mode may disable environment-driven terminal tripwires inside the outer VM. */
  safeMode?: () => boolean
  /** Remote channel runs are blocked unless the owner explicitly enables them. */
  allowRemote?: () => boolean
  isRemoteRun?: (runId: string) => boolean
  /** Owner-configured terminal command policy, read dynamically after every save. */
  enableDenyPatterns?: () => boolean
  allowPatterns?: () => string[]
  denyPatterns?: () => string[]
  /** Owner-configured default deadline in seconds: unset = 120 s default, 0 = no limit, >0 = that many seconds. */
  timeoutSeconds?: () => number | undefined
  /** Shared registry of running/finished commands. One per gateway; a private one is created when omitted. */
  processes: ProcessManagerPort
}

function isInside(base: string, target: string): boolean {
  const rel = path.relative(base, target)
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel))
}

function resolveCwd(root: string, requested: unknown, restrict: boolean, safeModeEnabled = terminalSafeMode()): string {
  const base = path.resolve(root)
  const target = typeof requested === "string" && requested.trim() ? path.resolve(base, requested) : base
  const confine = restrict || safeModeEnabled
  if (confine && !isInside(base, target)) throw new Error("cwd must stay inside the workspace.")
  if (!existsSync(target) || !statSync(target).isDirectory()) throw new Error(`cwd does not exist: ${target}`)
  if (!confine) return target
  // Compare real paths: a symlink inside the workspace must not lead out of it.
  const realTarget = realpathSync(target)
  let realBase = base
  try { realBase = realpathSync(base) } catch { /* workspace root missing: lexical check above already applied */ }
  if (!isInside(realBase, realTarget)) throw new Error("cwd must stay inside the workspace.")
  return realTarget
}

const clampSeconds = (value: unknown, fallback: number, min: number, max: number): number => {
  const n = Number(value)
  return Math.min(max, Math.max(min, Number.isFinite(n) && n !== 0 ? n : fallback))
}

/** Snapshot of a process for the model: final result when finished, a progress report while running. */
function shorten(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, Math.max(0, max - 1))}…` : value
}

export function describeProcess(proc: ManagedProcessPort, manager?: ProcessManagerPort): Record<string, unknown> {
  // `get` refreshes the host-owned process snapshot before its output cursors are read.
  proc = manager?.get(proc.id) ?? proc
  const out = proc.stdout.takeNew(MAX_OUTPUT_CHARS)
  const err = proc.stderr.takeNew(MAX_OUTPUT_CHARS)
  const omitted = out.omitted + err.omitted
  manager?.save(proc)
  const base = { command: proc.command, cwd: proc.cwd, process_id: proc.id, duration_ms: (proc.endedAt ?? Date.now()) - proc.startedAt }
  const outputEvidence = {
    // Incremental fields are useful while polling. The retained tails are cumulative,
    // so the final poll remains informative even when earlier polls consumed all deltas.
    stdout_tail: proc.stdout.tail(MAX_OUTPUT_CHARS),
    stderr_tail: proc.stderr.tail(MAX_OUTPUT_CHARS),
    stdout_total_chars: proc.stdout.total,
    stderr_total_chars: proc.stderr.total,
    stdout_delivered_chars: proc.stdout.delivered,
    stderr_delivered_chars: proc.stderr.delivered,
    output_was_empty: proc.stdout.total === 0 && proc.stderr.total === 0,
  }
  if (proc.status === "running") {
    return {
      ...base,
      ...outputEvidence,
      status: "running",
      elapsed_seconds: Math.round(base.duration_ms / 1000),
      new_stdout: out.text,
      new_stderr: err.text,
      ...(omitted ? { output_omitted_chars: omitted } : {}),
      message:
        `The command is STILL RUNNING and has not been stopped. Do not assume it succeeded or failed. ` +
        `The new_stdout/new_stderr fields contain only output since the previous poll; stdout_tail/stderr_tail contain the retained cumulative output. ` +
        `Call terminal_status with process_id "${proc.id}" to wait for it (it returns the moment the command exits, or after ~${MAX_WAIT_SECONDS}s with the newest output), ` +
        `terminal_kill to stop it, or continue other work: you will also get a system notice as soon as it finishes.`,
    }
  }
  proc.announced = true
  return {
    ...base,
    ...outputEvidence,
    status: proc.status,
    exit_code: proc.exitCode ?? null,
    signal: proc.signal ?? null,
    timed_out: Boolean(proc.timedOut),
    stdout: out.text,
    stderr: err.text,
    truncated: omitted > 0,
    output_summary: proc.stdout.total === 0 && proc.stderr.total === 0
      ? "The process produced no captured stdout or stderr."
      : `Captured ${proc.stdout.total} stdout characters and ${proc.stderr.total} stderr characters.`,
    ...(proc.error ? { error: proc.error } : {}),
  }
}

export interface CommandPatternResult {
  allowed: boolean
  blocked: boolean
  matchedWhitelist: string | null
  matchedBlacklist: string | null
}

/** Shared by the Config pattern tester and the terminal executor. Allow patterns bypass only
 * the configurable deny list; MIKI_TERMINAL_SAFE built-in protections remain independent. */
const NESTED_QUANTIFIER_RE = /\([^)]*[+*][^)]*\)[+*{]/
const MAX_REGEX_PATTERN_CHARS = 512
const MAX_REGEX_INPUT_CHARS = 16_384

function safeRegexTest(pattern: string, input: string): boolean {
  if (pattern.length > MAX_REGEX_PATTERN_CHARS || NESTED_QUANTIFIER_RE.test(pattern)) return false
  const bounded = input.length > MAX_REGEX_INPUT_CHARS ? input.slice(0, MAX_REGEX_INPUT_CHARS) : input
  return new RegExp(pattern, "i").test(bounded)
}

export function testCommandPatterns(
  command: string,
  allowPatterns: string[] = [],
  denyPatterns: string[] = [],
  enableDenyPatterns = true,
): CommandPatternResult {
  for (const pattern of allowPatterns) {
    try {
      if (safeRegexTest(pattern, command)) {
        return { allowed: true, blocked: false, matchedWhitelist: pattern, matchedBlacklist: null }
      }
    } catch { /* invalid patterns are rejected by the visual Config form */ }
  }
  if (enableDenyPatterns) {
    for (const pattern of denyPatterns) {
      try {
        if (safeRegexTest(pattern, command)) {
          return { allowed: false, blocked: true, matchedWhitelist: null, matchedBlacklist: pattern }
        }
      } catch { /* invalid patterns are rejected by the visual Config form */ }
    }
  }
  return { allowed: false, blocked: false, matchedWhitelist: null, matchedBlacklist: null }
}

/**
 * Terminal tools for an autonomous agent: terminal_run starts a command and waits for it in a
 * bounded slice, terminal_status waits again / reports progress, terminal_kill stops it. A slow
 * command is never killed by a timeout; the agent is told when it ends.
 */
export function createTerminalTools(options: TerminalToolOptions): EngineTool[] {
  const processes = options.processes
  const approvalMode = () => "required" as const
  const safeMode = () => options.safeMode?.() ?? terminalSafeMode()
  const assertExecutionAllowed = (runId: string) => {
    if (options.executionEnabled?.() === false) {
      throw new Error("Terminal command execution is disabled in Config.")
    }
    if (options.isRemoteRun?.(runId) && options.allowRemote?.() !== true) {
      throw new Error("Remote terminal command execution is disabled in Config.")
    }
  }

  /** Last time each running command produced output, observed at poll time. */
  const outputSeen = new Map<string, { total: number; at: number }>()
  /**
   * A foreground command that has been silent for SILENCE_PROMPT_SECONDS and ends on a question is waiting for
   * input that will never come (stdin is closed). Stop it and say why, so the agent can pick another approach.
   */
  const stopIfWaitingForInput = (proc: ManagedProcessPort): { silentSeconds: number; stopped: boolean } | undefined => {
    if (proc.status !== "running") { outputSeen.delete(proc.id); return undefined }
    const now = Date.now()
    const total = proc.stdout.total + proc.stderr.total
    const seen = outputSeen.get(proc.id)
    if (!seen || seen.total !== total) {
      outputSeen.set(proc.id, { total, at: seen ? now : Math.max(proc.startedAt, now - (total === 0 ? now - proc.startedAt : 0)) })
      if (!seen || total !== 0) return undefined
    }
    const silentSeconds = Math.round((now - (outputSeen.get(proc.id)?.at ?? now)) / 1000)
    if (silentSeconds < SILENCE_PROMPT_SECONDS || proc.detached) return { silentSeconds, stopped: false }
    const text = `${proc.stdout.tail(400)}\n${proc.stderr.tail(400)}`
    if (!looksLikeInputPrompt(proc.stderr.total > 0 && proc.stdout.total === 0 ? proc.stderr.tail(400) : proc.stdout.tail(400)) && !looksLikeInputPrompt(text)) {
      return { silentSeconds, stopped: false }
    }
    processes.kill(proc.id)
    return { silentSeconds, stopped: true }
  }
  const withSilenceReport = async (proc: ManagedProcessPort): Promise<Record<string, unknown>> => {
    const silence = stopIfWaitingForInput(proc)
    if (silence?.stopped) await processes.waitForExit(proc.id, 2000)
    const described = describeProcess(proc, processes)
    if (!silence) return described
    if (silence.stopped) {
      return {
        ...described,
        waiting_for_input: true,
        silent_seconds: silence.silentSeconds,
        message: `The command was waiting for interactive input (no output for ${silence.silentSeconds}s and the last output looks like a prompt) and was stopped, because the terminal has no stdin. ` +
          "Re-run it non-interactively: pass the answer as a flag (-y, --yes, --force), pipe it in (echo y | cmd), or set credentials through the environment.",
      }
    }
    return silence.silentSeconds >= 10 ? { ...described, silent_seconds: silence.silentSeconds } : described
  }

  const run: EngineTool = {
    name: "terminal_run",
    description:
      "Run any shell command like a human at a terminal (builds, tests, git, package managers, scripts, installs, system inspection). Reserve for shell, file, build, git, and code tasks—do not use shell commands to open, browse, or interact with web pages or desktop GUIs; use browser_* or computer_* instead. " +
      `This machine runs ${process.platform === "win32" ? "Windows: commands run in cmd.exe, so use Windows commands (or powershell -Command) and Windows paths" : process.platform === "darwin" ? "macOS: commands run in sh (zsh-compatible), so use POSIX commands" : "Linux: commands run in sh (POSIX)"}. ` +
      `It waits up to wait_seconds (default ${MAX_WAIT_SECONDS}) for the command to finish and returns stdout, stderr and the exit code. ` +
      "A foreground command that is still running after wait_seconds is not killed yet: you get status \"running\" with a process_id and the output so far; then use terminal_status to wait again, " +
      `or terminal_kill to stop it. Foreground commands are stopped automatically after ${DEFAULT_FOREGROUND_DEADLINE_SECONDS}s unless you pass timeout_seconds (up to ${MAX_AGENT_DEADLINE_SECONDS}s). ` +
      "Use background:true for servers, watchers and very long jobs: they have no deadline. " +
      "stdin is closed and prompts are disabled (CI=1, GIT_TERMINAL_PROMPT=0, DEBIAN_FRONTEND=noninteractive): pass -y/--yes style flags instead of expecting to answer questions. " +
      "A command that sits silent on a prompt is stopped and reported as waiting_for_input.",
    risk: "destructive",
    get approval() { return approvalMode() },
    timeoutMs: SLICE_TOOL_TIMEOUT_MS,
    parameters: {
      type: "object",
      properties: {
        command: { type: "string", description: "Shell command to run." },
        cwd: { type: "string", description: "Working directory (relative to the workspace, or absolute). Default: workspace root." },
        wait_seconds: { type: "integer", minimum: 1, maximum: MAX_WAIT_SECONDS, description: `How long to wait for the command before reporting that it is still running (default ${MAX_WAIT_SECONDS}).` },
        background: { type: "boolean", description: "Start the command and return immediately; it keeps running after this run ends. Use for dev servers and long jobs." },
        timeout_seconds: { type: "integer", minimum: 1, description: `Hard limit: stop the command after this many seconds (default ${DEFAULT_FOREGROUND_DEADLINE_SECONDS} for foreground, none for background; maximum ${MAX_AGENT_DEADLINE_SECONDS}).` },
      },
      required: ["command"],
      additionalProperties: false,
    },
    async execute(input, context) {
      const command = typeof input.command === "string" ? input.command.trim() : ""
      if (!command) throw new Error("command is required.")
      assertExecutionAllowed(context.runId)
      const configuredPatterns = testCommandPatterns(
        command,
        options.allowPatterns?.() ?? [],
        options.denyPatterns?.() ?? [],
        options.enableDenyPatterns?.() === true,
      )
      if (configuredPatterns.blocked) {
        throw new Error(`Command blocked by configured deny pattern (${configuredPatterns.matchedBlacklist}).`)
      }
      const safeModeEnabled = safeMode()
      const blocked = blockedReason(command, safeModeEnabled)
      if (blocked) throw new Error(`Command blocked by terminal policy (${blocked}).`)
      const cwd = resolveCwd(options.root(), input.cwd, options.restrictToWorkspace(), safeModeEnabled)
      const background = input.background === true
      const configuredTimeout = options.timeoutSeconds?.()
      const hardLimit = resolveCommandDeadlineMs({ background, requestedSeconds: input.timeout_seconds, configuredSeconds: configuredTimeout })
      const proc = processes.start({
        command,
        cwd,
        env: sanitizedEnv(safeModeEnabled),
        runId: context.runId,
        ...(context.sessionId ? { sessionId: context.sessionId } : {}),
        detached: background,
        ...(hardLimit ? { killAfterMs: hardLimit } : {}),
      })
      // Background: only wait briefly so an immediate failure (typo, missing binary) is reported right away.
      const waitMs = background ? 1500 : clampSeconds(input.wait_seconds, MAX_WAIT_SECONDS, 1, MAX_WAIT_SECONDS) * 1000
      await processes.waitForExit(proc.id, waitMs, context.signal)
      if (context.signal.aborted && proc.status === "running" && !background) {
        // The run was cancelled (Stop pressed): do not leave an orphaned foreground command behind.
        processes.kill(proc.id)
        await processes.waitForExit(proc.id, 2000)
      }
      return background ? describeProcess(proc, processes) : await withSilenceReport(proc)
    },
  }

  const status: EngineTool = {
    name: "terminal_status",
    description:
      "Check a command started with terminal_run. Waits until the command exits (returns immediately when it does) or up to wait_seconds. " +
      "new_stdout/new_stderr contain incremental output; stdout_tail/stderr_tail and character counters preserve cumulative evidence across polls. Without process_id it lists the commands of this session.",
    risk: "read",
    repeatSafe: true,
    approval: "auto",
    timeoutMs: SLICE_TOOL_TIMEOUT_MS,
    parameters: {
      type: "object",
      properties: {
        process_id: { type: "string", description: "process_id returned by terminal_run. Omit to list all commands." },
        wait_seconds: { type: "integer", minimum: 0, maximum: MAX_WAIT_SECONDS, description: `Wait up to this long for the command to exit (default ${MAX_WAIT_SECONDS}, 0 = just report).` },
      },
      additionalProperties: false,
    },
    async execute(input, context) {
      const id = typeof input.process_id === "string" ? input.process_id.trim() : ""
      if (!id) {
        return {
          processes: processes.list(context.sessionId).map((proc) => ({
            process_id: proc.id,
            command: shorten(proc.command, 120),
            status: proc.status,
            elapsed_seconds: Math.round(((proc.endedAt ?? Date.now()) - proc.startedAt) / 1000),
            ...(proc.status === "running" ? {} : { exit_code: proc.exitCode ?? null }),
          })),
        }
      }
      const proc = processes.get(id)
      if (!proc) throw new Error(`Unknown process_id "${id}". Call terminal_status without process_id to list commands.`)
      const wait = input.wait_seconds === 0 ? 0 : clampSeconds(input.wait_seconds, MAX_WAIT_SECONDS, 0, MAX_WAIT_SECONDS)
      if (wait > 0) await processes.waitForExit(id, wait * 1000, context.signal)
      return await withSilenceReport(proc)
    },
  }

  const kill: EngineTool = {
    name: "terminal_kill",
    description: "Stop a running command started with terminal_run (and its child processes).",
    risk: "destructive",
    get approval() { return approvalMode() },
    parameters: {
      type: "object",
      properties: { process_id: { type: "string", description: "process_id returned by terminal_run." } },
      required: ["process_id"],
      additionalProperties: false,
    },
    async execute(input) {
      const id = typeof input.process_id === "string" ? input.process_id.trim() : ""
      const proc = processes.get(id)
      if (!proc) throw new Error(`Unknown process_id "${id}".`)
      processes.kill(id)
      await processes.waitForExit(id, 3000)
      return describeProcess(proc, processes)
    },
  }

  const delegate: EngineTool = {
    name: "delegate_coding_agent",
    description:
      "Hand a substantial coding or build task to an installed coding-agent CLI (claude, codex or gemini) instead of writing the code yourself. " +
      "Give a complete, self-contained prompt and the project directory. Works like terminal_run: if status is \"running\", follow it with terminal_status; verify the result (files, tests) before reporting success.",
    risk: "destructive",
    get approval() { return approvalMode() },
    timeoutMs: SLICE_TOOL_TIMEOUT_MS,
    parameters: {
      type: "object",
      properties: {
        prompt: { type: "string", description: "Full task description for the coding agent." },
        cwd: { type: "string", description: "Project directory (default: workspace root)." },
        agent: { type: "string", enum: Object.keys(CODING_AGENTS), description: "Which CLI to use. Default: first installed." },
        wait_seconds: { type: "integer", minimum: 1, maximum: MAX_WAIT_SECONDS },
      },
      required: ["prompt"],
      additionalProperties: false,
    },
    async execute(input, context) {
      const prompt = typeof input.prompt === "string" ? input.prompt.trim() : ""
      if (!prompt) throw new Error("prompt is required.")
      assertExecutionAllowed(context.runId)
      const resolved = resolveCodingAgent(typeof input.agent === "string" ? input.agent : undefined)
      if ("error" in resolved) throw new Error(resolved.error)
      // The command is assembled by Miki (or set by the owner in MIKI_CODING_AGENT_COMMAND), never by the model, so it is not run through the blocklist.
      const safeModeEnabled = safeMode()
      const cwd = resolveCwd(options.root(), input.cwd, options.restrictToWorkspace(), safeModeEnabled)
      let promptPath: string | undefined
      if (resolved.promptFile) {
        promptPath = path.join(cwd, resolved.promptFile)
        writeFileSync(promptPath, prompt, { encoding: "utf8", mode: 0o600, flag: "wx" })
      }
      const cleanup = () => { if (promptPath) { try { rmSync(promptPath, { force: true }) } catch { /* best effort */ } } }
      const configuredPatterns = testCommandPatterns(
        resolved.command,
        options.allowPatterns?.() ?? [],
        options.denyPatterns?.() ?? [],
        options.enableDenyPatterns?.() === true,
      )
      if (configuredPatterns.blocked) {
        cleanup()
        throw new Error(`Command blocked by configured deny pattern (${configuredPatterns.matchedBlacklist}).`)
      }
      // A delegated coding agent legitimately runs for a long time: no default deadline, only an owner-configured one.
      const delegateTimeout = options.timeoutSeconds?.()
      const hardLimit = Number.isFinite(delegateTimeout) && delegateTimeout! > 0 ? Math.floor(delegateTimeout!) * 1000 : undefined
      let proc: ManagedProcessPort
      try {
        proc = processes.start({
          command: resolved.command,
          cwd,
          env: { ...sanitizedEnv(safeModeEnabled), MIKI_DELEGATE_PROMPT: prompt },
          runId: context.runId,
          ...(context.sessionId ? { sessionId: context.sessionId } : {}),
          detached: false,
          ...(hardLimit ? { killAfterMs: hardLimit } : {}),
          onExit: cleanup,
        })
      } catch (error) {
        cleanup()
        throw error
      }
      await processes.waitForExit(proc.id, clampSeconds(input.wait_seconds, MAX_WAIT_SECONDS, 1, MAX_WAIT_SECONDS) * 1000, context.signal)
      return { agent: resolved.name, ...describeProcess(proc, processes) }
    },
  }

  return [run, status, kill, delegate]
}

/** Back-compat: the terminal_run tool alone (tests and callers that only need the runner). */
export function createTerminalTool(options: TerminalToolOptions): EngineTool {
  return createTerminalTools(options)[0]
}
