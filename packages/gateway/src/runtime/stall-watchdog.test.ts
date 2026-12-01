import { describe, expect, it } from "vitest"
import { sweepStalledRuns, type StalledRunInfo } from "./stall-watchdog.js"

const run = (run_id: string, phase: string, stalled: boolean): StalledRunInfo => ({ run_id, phase, stalled, report: `${run_id} ${phase}` })

describe("stall watchdog", () => {
  it("cancels a frozen run once, leaves healthy runs and human/queue waits alone", () => {
    const cancelled: string[] = []
    const logs: string[] = []
    const handled = new Set<string>()
    const options = {
      phases: () => [run("frozen", "tool:terminal_run", true), run("ok", "model_call", false), run("human", "waiting_approval", true), run("queued", "waiting_slot", true)],
      cancel: (id: string) => { cancelled.push(id); return true },
      log: (m: string) => logs.push(m),
    }
    expect(sweepStalledRuns(options, handled)).toEqual(["frozen"])
    expect(sweepStalledRuns(options, handled)).toEqual([])
    expect(cancelled).toEqual(["frozen"])
    expect(logs.some((l) => l.includes("cancelling frozen run"))).toBe(true)
  })

  it("forgets a run/phase once it is gone, so a later stall in a new phase is handled", () => {
    const handled = new Set<string>()
    let phases = [run("r", "model_call", true)]
    const options = { phases: () => phases, cancel: () => true, log: () => undefined }
    expect(sweepStalledRuns(options, handled)).toEqual(["r"])
    phases = []
    sweepStalledRuns(options, handled)
    expect(handled.size).toBe(0)
    phases = [run("r", "model_call", true)]
    expect(sweepStalledRuns(options, handled)).toEqual(["r"])
  })
})
