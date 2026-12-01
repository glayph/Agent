import { describe, expect, it } from "@jest/globals"
import { mkdtempSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import {
  DEFAULT_FOREGROUND_DEADLINE_SECONDS, looksLikeInputPrompt, NON_INTERACTIVE_ENV, resolveCommandDeadlineMs, sanitizedEnv,
} from "@miki/core/plugins/tools"
import { createTerminalTool, createTerminalTools } from "./terminal-tool.js"

const ctx = () => ({ runId: "r", callId: "c", signal: new AbortController().signal })
const root = () => mkdtempSync(path.join(os.tmpdir(), "miki-deadline-"))

describe("resolveCommandDeadlineMs", () => {
  it("defaults foreground commands to 60 s and background commands to none", () => {
    expect(resolveCommandDeadlineMs({ background: false })).toBe(DEFAULT_FOREGROUND_DEADLINE_SECONDS * 1000)
    expect(resolveCommandDeadlineMs({ background: true })).toBeUndefined()
  })
  it("lets the agent ask for more, capped at 1800 s", () => {
    expect(resolveCommandDeadlineMs({ background: false, requestedSeconds: 600 })).toBe(600_000)
    expect(resolveCommandDeadlineMs({ background: false, requestedSeconds: 99_999 })).toBe(1_800_000)
    expect(resolveCommandDeadlineMs({ background: true, requestedSeconds: 5 })).toBe(5_000)
  })
  it("treats config 0 as an explicit opt-out and config > 0 as the new default", () => {
    expect(resolveCommandDeadlineMs({ background: false, configuredSeconds: 0 })).toBeUndefined()
    expect(resolveCommandDeadlineMs({ background: false, configuredSeconds: 45 })).toBe(45_000)
    expect(resolveCommandDeadlineMs({ background: false, requestedSeconds: 3600, configuredSeconds: 7200 })).toBe(3_600_000)
  })
})

describe("looksLikeInputPrompt", () => {
  it.each(["Do you want to continue? [y/N]", "Proceed (yes/no)?", "Password: ", "[sudo] password for bob: ", "Press any key to continue", "Username for 'https://github.com': ", "Enter a value:"])(
    "flags %j", (text) => expect(looksLikeInputPrompt(text)).toBe(true))
  it.each(["Compiling 3 files...", "done\n", "listening on :8080", ""])("ignores %j", (text) => expect(looksLikeInputPrompt(text)).toBe(false))
})

describe("sanitizedEnv", () => {
  it("adds non-interactive defaults but never overrides what the owner set", () => {
    const before = { ...process.env }
    try {
      delete process.env.GIT_TERMINAL_PROMPT
      process.env.PAGER = "less"
      const env = sanitizedEnv(false)
      expect(env.GIT_TERMINAL_PROMPT).toBe("0")
      expect(env.DEBIAN_FRONTEND).toBe("noninteractive")
      expect(env.CI).toBe(before.CI ?? NON_INTERACTIVE_ENV.CI)
      expect(env.PAGER).toBe("less")
    } finally { process.env = before }
  })
})

describe("terminal_run deadline and prompts (real processes)", () => {
  it("kills a foreground command at its deadline and reports timed_out", async () => {
    const tool = createTerminalTool({ root: () => root(), restrictToWorkspace: () => false })
    const started = Date.now()
    const result = await tool.execute({ command: "sleep 100000", timeout_seconds: 1, wait_seconds: 5 }, ctx()) as Record<string, unknown>
    expect(Date.now() - started).toBeLessThan(8_000)
    expect(result.status).not.toBe("running")
    expect(result.timed_out).toBe(true)
  }, 20_000)

  it("closes stdin and disables prompts: `read` gets EOF instead of hanging", async () => {
    const tool = createTerminalTool({ root: () => root(), restrictToWorkspace: () => false })
    const result = await tool.execute({ command: "read -r x; echo got=[$x] pager=$PAGER term=$GIT_TERMINAL_PROMPT", wait_seconds: 10 }, ctx()) as { status: string; stdout: string }
    expect(result.status).toBe("exited")
    expect(result.stdout).toContain("got=[]")
    expect(result.stdout).toContain("term=0")
  }, 20_000)

  it("applies the owner-configured default deadline when the agent passes none", async () => {
    const tool = createTerminalTool({ root: () => root(), restrictToWorkspace: () => false, timeoutSeconds: () => 1 })
    const result = await tool.execute({ command: "sleep 100000", wait_seconds: 5 }, ctx()) as Record<string, unknown>
    expect(result.timed_out).toBe(true)
  }, 20_000)

  it("does not put a deadline on background commands", async () => {
    const tools = createTerminalTools({ root: () => root(), restrictToWorkspace: () => false, timeoutSeconds: () => 1 })
    const [run, , kill] = tools
    const started = await run.execute({ command: "sleep 30", background: true }, ctx()) as { process_id: string; status: string }
    await new Promise((r) => setTimeout(r, 2_500))
    const poll = await tools[1].execute({ process_id: started.process_id, wait_seconds: 0 }, ctx()) as { status: string }
    expect(poll.status).toBe("running")
    await kill.execute({ process_id: started.process_id }, ctx())
  }, 20_000)
})
