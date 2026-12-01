/**
 * Last line of defence against a frozen run. Every wait already has its own limit (model timeouts, tool deadlines);
 * if a run still sits in one phase past its budget with no sign of life, it is cancelled so its owner (the chat
 * runner or the autonomy supervisor) can start over with fresh state instead of hanging.
 *
 * waiting_approval is a human decision and waiting_slot is handled by preemption, so neither is cancelled.
 */
export interface StalledRunInfo { run_id: string; phase: string; stalled: boolean; report: string }

export interface StallWatchdogOptions {
  phases: () => StalledRunInfo[]
  /** Cancels the run; returns true when it was running. */
  cancel: (runId: string, reason: string) => boolean
  log: (message: string) => void
  intervalMs?: number
}

const NEVER_CANCEL = new Set(["waiting_approval", "waiting_slot"])

/** One sweep. Returns the run ids it cancelled. `handled` remembers run+phase so a run is not cancelled twice. */
export function sweepStalledRuns(options: StallWatchdogOptions, handled: Set<string>): string[] {
  const cancelled: string[] = []
  const live = new Set<string>()
  for (const run of options.phases()) {
    const key = `${run.run_id}|${run.phase}`
    live.add(key)
    if (!run.stalled) continue
    if (NEVER_CANCEL.has(run.phase)) {
      if (!handled.has(key)) { handled.add(key); options.log(`Stall watchdog: ${run.report}`) }
      continue
    }
    if (handled.has(key)) continue
    handled.add(key)
    options.log(`Stall watchdog cancelling frozen run: ${run.report}`)
    try { if (options.cancel(run.run_id, run.report)) cancelled.push(run.run_id) } catch (error) {
      options.log(`Stall watchdog could not cancel ${run.run_id}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  for (const key of handled) if (!live.has(key)) handled.delete(key)
  return cancelled
}

export function startStallWatchdog(options: StallWatchdogOptions): () => void {
  const handled = new Set<string>()
  const timer = setInterval(() => sweepStalledRuns(options, handled), Math.max(1_000, options.intervalMs ?? 15_000))
  timer.unref?.()
  return () => clearInterval(timer)
}
