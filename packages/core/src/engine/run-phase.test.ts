import { RunPhaseTracker } from "./run-phase.js";
import type { EngineEvent } from "./types.js";

const ev = (e: Partial<EngineEvent> & { type: EngineEvent["type"] }) => e as unknown as EngineEvent;

describe("RunPhaseTracker", () => {
  let t = 0;
  const now = () => t;
  beforeEach(() => { t = 1_000_000; });

  it("tracks the phase and how long the run has been in it", () => {
    const tracker = new RunPhaseTracker(undefined, now);
    tracker.observe(ev({ type: "run.started", runId: "r1" }));
    tracker.observe(ev({ type: "tool.started", runId: "r1", tool: "terminal_run", callId: "c1" }));
    t += 4 * 60_000;
    const [snap] = tracker.snapshot();
    expect(snap.phase).toBe("tool:terminal_run");
    expect(snap.phase_age_ms).toBe(240_000);
    expect(snap.report).toMatch(/tool:terminal_run for 4 min; last sign of activity 4 min ago/);
    expect(snap.stalled).toBe(false);
  });

  it("flags a silent tool as stalled once past its budget, but not one that keeps heartbeating", () => {
    const tracker = new RunPhaseTracker(undefined, now);
    tracker.observe(ev({ type: "tool.started", runId: "silent", tool: "terminal_run", callId: "a" }));
    tracker.observe(ev({ type: "tool.started", runId: "alive", tool: "file_run", callId: "b" }));
    t += 370_000;
    tracker.observe(ev({ type: "tool.heartbeat", runId: "alive" }));
    const stalled = tracker.stalled();
    expect(stalled.map((s) => s.run_id)).toEqual(["silent"]);
    expect(stalled[0].report).toMatch(/STALLED/);
  });

  it("moves through model_call, model_retry and back, and forgets finished runs", () => {
    const tracker = new RunPhaseTracker(undefined, now);
    tracker.observe(ev({ type: "model.call_started", runId: "r", streaming: true }));
    expect(tracker.snapshot()[0].phase).toBe("model_call");
    tracker.observe(ev({ type: "model.retrying", runId: "r", retry: 2, delayMs: 6000, reason: "timeout" }));
    expect(tracker.snapshot()[0]).toMatchObject({ phase: "model_retry", detail: expect.stringContaining("retry 2") });
    tracker.observe(ev({ type: "model.resumed", runId: "r" }));
    expect(tracker.snapshot()[0].phase).toBe("model_call");
    tracker.observe(ev({ type: "run.finished", runId: "r" }));
    expect(tracker.snapshot()).toEqual([]);
  });

  it("flags a run that waits for an execution slot longer than 120 s", () => {
    const tracker = new RunPhaseTracker(undefined, now);
    tracker.mark("fg", "waiting_slot", "behind goal #4");
    t += 121_000;
    expect(tracker.stalled()[0]).toMatchObject({ run_id: "fg", phase: "waiting_slot" });
  });
});
