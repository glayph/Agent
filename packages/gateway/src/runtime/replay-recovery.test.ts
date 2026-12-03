import Database from "better-sqlite3"
import { RecoveryManager } from "./recovery-manager.js"
import { ReplaySweeper, type ReplayCandidate } from "./replay-sweeper.js"

function chatDb() {
  const db = new Database(":memory:")
  db.exec("CREATE TABLE chat_messages (id TEXT PRIMARY KEY, session_id TEXT, role TEXT, content TEXT, created_at TEXT, kind TEXT DEFAULT 'normal', context_id TEXT, status TEXT DEFAULT 'completed', status_detail TEXT)")
  return db
}
const add = (db: Database.Database, id: string, ctx: string, status: string, at: string, detail: string | null = null, failureKind: string | null = null) =>
  db.prepare("INSERT INTO chat_messages(id,session_id,role,content,created_at,context_id,status,status_detail,failure_kind) VALUES(?,?,?,?,?,?,?,?,?)").run(id, ctx, "user", "hi", at, ctx, status, detail, failureKind)

describe("recovery manager", () => {
  it("declares recovery only after three green checks in a row, then replays once", async () => {
    const db = chatDb()
    const results = [false, false, true, true, false, true, true, true]
    let i = 0
    const recovered = jest.fn(async () => 2)
    const m = new RecoveryManager({ db, check: async () => ({ ok: results[i++], reason: "model server is not reachable" }), onRecovered: recovered, log: () => undefined })
    expect(await m.tick()).toBe("disrupted")
    expect(await m.tick()).toBe("disrupted")
    expect(await m.tick()).toBe("recovering")
    expect(await m.tick()).toBe("recovering")
    expect(await m.tick()).toBe("disrupted") // flapped: the green streak starts over
    await m.tick(); await m.tick()
    expect(recovered).not.toHaveBeenCalled()
    expect(await m.tick()).toBe("healthy")
    expect(recovered).toHaveBeenCalledTimes(1)
    const [incident] = m.recentIncidents()
    expect(incident).toMatchObject({ replayed: 2, reason: "model server is not reachable" })
    expect(incident.ended_at).not.toBeNull()
    expect(incident.checks_failed).toBeGreaterThanOrEqual(3)
  })

  it("stays quiet while healthy and closes an incident left open by a crash", async () => {
    const db = chatDb()
    const down = new RecoveryManager({ db, check: async () => ({ ok: false, reason: "x" }), log: () => undefined })
    await down.tick()
    const again = new RecoveryManager({ db, check: async () => ({ ok: true }), log: () => undefined })
    expect(db.prepare("SELECT COUNT(*) n FROM recovery_incidents WHERE ended_at IS NULL").get()).toEqual({ n: 0 })
    expect(await again.tick()).toBe("healthy")
  })
})

describe("replay sweeper", () => {
  const NOW = Date.parse("2026-10-27T12:00:00.000Z")
  const outcome = { status: "completed", runId: "r" } as never
  function build(extra: Partial<ConstructorParameters<typeof ReplaySweeper>[0]> = {}) {
    const db = chatDb()
    const order: string[] = []
    const given: string[] = []
    const sweeper = new ReplaySweeper({
      db, now: () => NOW, log: () => undefined, isContextActive: () => false,
      replay: async (m: ReplayCandidate) => { order.push(m.id); db.prepare("UPDATE chat_messages SET status='completed' WHERE id=?").run(m.id); return outcome },
      onGivenUp: (m, why) => given.push(`${m.id}:${why}`),
      ...extra,
    })
    return { db, order, given, sweeper }
  }

  it("replays unanswered and temporarily failed messages in order, and leaves real failures alone", async () => {
    const { db, order, sweeper } = build()
    add(db, "m1", "c1", "processing", "2026-10-27T11:00:00.000Z")
    add(db, "m2", "c1", "failed", "2026-10-27T11:01:00.000Z", "Provider connection reset.", "network")
    add(db, "m3", "c2", "failed", "2026-10-27T11:02:00.000Z", "The provider rejected the API key.", "auth")
    add(db, "m4", "c2", "completed", "2026-10-27T11:03:00.000Z")
    const result = await sweeper.sweep("test")
    expect(order).toEqual(["m1", "m2"]) // c1 kept in order; m3 (a real refusal) and m4 (done) untouched
    expect(result).toMatchObject({ replayed: 2, skipped: 1 })
  })

  it("never touches a conversation whose turn is still running", async () => {
    const { db, order, sweeper } = build({ isContextActive: (c) => c === "busy" })
    add(db, "a", "busy", "retrying", "2026-10-27T11:00:00.000Z")
    add(db, "b", "idle", "queued", "2026-10-27T11:00:01.000Z")
    await sweeper.sweep("test")
    expect(order).toEqual(["b"])
  })

  it("sets a poison message aside after three attempts instead of replaying it for ever", async () => {
    const { db, order, given, sweeper } = build({ maxAttempts: 3, replay: async () => { throw new Error("boom") } })
    add(db, "poison", "c1", "queued", "2026-10-27T11:00:00.000Z")
    for (let i = 0; i < 3; i += 1) await sweeper.sweep("test") // three failed attempts
    const result = await sweeper.sweep("test")
    expect(result.quarantined).toBe(1)
    expect(given).toEqual(["poison:quarantined"])
    expect(db.prepare("SELECT replay_attempts a, replay_state s FROM chat_messages WHERE id='poison'").get()).toEqual({ a: 3, s: "quarantined" })
    await sweeper.sweep("test")
    expect(order).toEqual([])
    expect(given).toHaveLength(1) // the user is told once
  })

  it("quarantines a persistently failing replay after the bounded default attempt budget", async () => {
    const { db, order, given, sweeper } = build({ replay: async () => { const error = new Error("provider connection reset"); Object.assign(error, { code: "ECONNRESET" }); throw error } })
    add(db, "recovering", "c1", "queued", "2026-10-27T11:00:00.000Z")
    for (let i = 0; i < 6; i += 1) {
      const result = await sweeper.sweep("provider outage")
      expect(result.quarantined).toBe(0)
    }
    expect(order).toEqual([])
    expect(db.prepare("SELECT replay_attempts a, replay_state s FROM chat_messages WHERE id='recovering'").get()).toEqual({ a: 6, s: null })
    const final = await sweeper.sweep("provider outage")
    expect(final.quarantined).toBe(1)
    expect(given).toEqual(["recovering:quarantined"])
  })

  it("expires abandoned replay messages after the bounded default retention period", async () => {
    const { db, order, sweeper, given } = build()
    add(db, "old-default", "c1", "queued", "2020-01-01T00:00:00.000Z")
    const result = await sweeper.sweep("restart recovery")
    expect(order).toEqual([])
    expect(result.expired).toBe(1)
    expect(given).toEqual(["old-default:expired"])
  })

  it("does not replay messages older than the time limit, and reports them once", async () => {
    const { db, order, given, sweeper } = build({ ttlMs: 60 * 60_000 })
    add(db, "old", "c1", "queued", "2026-10-27T08:00:00.000Z")
    add(db, "new", "c1", "queued", "2026-10-27T11:30:00.000Z")
    await sweeper.sweep("test"); await sweeper.sweep("test")
    expect(order).toEqual(["new"])
    expect(given).toEqual(["old:expired"])
  })

  it("honors an explicit replay concurrency ceiling", async () => {
    let active = 0, peak = 0
    const { db, sweeper } = build({ concurrency: 2, replay: async () => { active += 1; peak = Math.max(peak, active); await new Promise((r) => setTimeout(r, 15)); active -= 1; return outcome } })
    for (let i = 0; i < 6; i += 1) add(db, `m${i}`, `c${i}`, "queued", `2026-10-27T11:0${i}:00.000Z`)
    const result = await sweeper.sweep("test")
    expect(result.replayed).toBe(6)
    expect(peak).toBe(2)
  })

  it("applies cooldown backoff for rate_limit failures instead of quarantining in 30 minutes, and wakes when quota resets", async () => {
    let clock = NOW
    let failMode = true
    const db = chatDb()
    const order: string[] = []
    const sweeper = new ReplaySweeper({
      db,
      now: () => clock,
      log: () => undefined,
      isContextActive: () => false,
      replay: async (m) => {
        if (failMode) {
          db.prepare("UPDATE chat_messages SET status='failed', failure_kind='rate_limit' WHERE id=?").run(m.id)
          return { status: "failed", runId: "r" } as never
        }
        order.push(m.id)
        db.prepare("UPDATE chat_messages SET status='completed', failure_kind=NULL WHERE id=?").run(m.id)
        return outcome
      },
    })
    add(db, "rl1", "c1", "failed", "2026-10-27T11:55:00.000Z", "Quota reached", "rate_limit")
    // First 6 sweeps at 5-minute intervals: attempt 1 schedules 5m cooldown, attempt 2 schedules 15m, etc. — never quarantined at 6!
    for (let i = 0; i < 6; i += 1) {
      const res = await sweeper.sweep("periodic")
      expect(res.quarantined).toBe(0)
      clock += 5 * 60_000
    }
    // 5 hours later, quota resets and the agent autonomously recovers without user input
    clock = NOW + 5 * 60 * 60_000
    failMode = false
    const recovered = await sweeper.sweep("periodic")
    expect(recovered.replayed).toBe(1)
    expect(order).toEqual(["rl1"])
  })
})
