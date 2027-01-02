import { describe, expect, it } from "@jest/globals"
import { createRequire } from "node:module"
import * as fs from "node:fs"
import * as os from "node:os"
import * as path from "node:path"
import { createMemoryJudge, parseJudgements, type MemoryJudgeStore } from "./memory-judge.js"

const TKG = createRequire(path.resolve("package.json"))(path.resolve("packages/memory/src/temporal-knowledge-graph.js"))

const SAMPLES = [
  "আগামীকাল সকালে সার্ভার বন্ধ হয়ে যাবে, এটা খুব জরুরি।",
  "This is urgent: the production server goes down tomorrow.",
  "Kal server down hobe, eta khub urgent, please মনে রাখো।",
]

function open() {
  const tkg = new TKG(path.join(fs.mkdtempSync(path.join(os.tmpdir(), "judge-")), "tkg.db"))
  tkg.initializeSync()
  for (const content of SAMPLES) tkg.writeEvent({ content, source: "user", event_type: "message" })
  return tkg
}
const rows = (tkg: any) => tkg.db.prepare("SELECT content, importance, memory_category AS region, is_special AS special FROM events ORDER BY rowid").all()

describe("memory judge", () => {
  it("stores Bengali, English and mixed text as neutral before judging", () => {
    for (const row of rows(open())) expect(row).toMatchObject({ importance: 0.5, region: "daily", special: 0 })
  })

  it("applies the model's judgement in every language", async () => {
    const tkg = open()
    const judge = createMemoryJudge({
      store: () => tkg as MemoryJudgeStore,
      complete: () => async () => JSON.stringify({ items: SAMPLES.map((_, i) => ({ n: i + 1, importance: 0.9, region: "long_term", reason: "urgent outage" })) }),
    })
    expect(await judge()).toBe(3)
    for (const row of rows(tkg)) expect(row).toMatchObject({ importance: 0.9, region: "long_term", special: 1 })
    expect(tkg.pendingJudgements()).toHaveLength(0)
  })

  it("stays neutral when the model fails, and stops retrying after three attempts", async () => {
    const tkg = open()
    const judge = createMemoryJudge({ store: () => tkg as MemoryJudgeStore, complete: () => async () => { throw new Error("offline") } })
    await judge()
    expect(tkg.pendingJudgements()).toHaveLength(3)
    await judge()
    await judge()
    expect(tkg.pendingJudgements()).toHaveLength(0)
    for (const row of rows(tkg)) expect(row).toMatchObject({ importance: 0.5, region: "daily" })
  })

  it("rejects out-of-range or unknown values", () => {
    expect(parseJudgements('{"items":[{"n":1,"importance":7,"region":"daily"},{"n":2,"importance":0.2,"region":"nope"}]}').size).toBe(0)
    expect(parseJudgements("not json").size).toBe(0)
  })
})
