import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import path from "node:path"

/**
 * Writes what the agent learned from its own work into identity/AGENTS.txt, under "Agent-Proposed
 * Additions", so every later model call reads it as part of who the agent is. The section is rewritten
 * from the current set of applied lessons (not appended forever), so the file, and therefore every
 * prompt, stays short.
 */

const HEADING = "## Agent-Proposed Additions"
const NOTE = "<!-- Lessons from the agent's own reviews are written here automatically; the list is kept short. -->"

export interface LessonOptions {
  maxLines?: number
  maxChars?: number
  now?: () => Date
}

/** First existing identity directory that has an AGENTS.txt: the configured path, then <workspace>/identity. */
export function resolveIdentityDir(workspaceRoot: string, configuredPath?: string): string | undefined {
  const candidates = [
    ...(configuredPath?.trim() ? [path.resolve(workspaceRoot, configuredPath.trim())] : []),
    path.join(workspaceRoot, "identity"),
    path.join(workspaceRoot, "config", "identity"),
  ]
  return candidates.find((dir) => existsSync(path.join(dir, "AGENTS.txt")))
}

function clean(line: string, maxChars: number): string {
  return line.replace(/^[-*\s]+/, "").replace(/\s+/g, " ").trim().slice(0, maxChars)
}

/**
 * Replaces the lessons section of AGENTS.txt with the given guidance lines (one per line, as returned by
 * the learning engine). Returns true when the file changed.
 */
export function syncLearnedLessons(identityDir: string, guidance: string, options: LessonOptions = {}): boolean {
  const file = path.join(identityDir, "AGENTS.txt")
  if (!existsSync(file)) return false
  const maxLines = options.maxLines ?? 5
  const maxChars = options.maxChars ?? 220
  const date = (options.now?.() ?? new Date()).toISOString().slice(0, 10)
  const lessons = [...new Set(guidance.split("\n").map((line) => clean(line, maxChars)).filter(Boolean))].slice(0, maxLines)
  if (lessons.length === 0) return false

  const text = readFileSync(file, "utf8")
  const index = text.indexOf(HEADING)
  const head = index >= 0 ? text.slice(0, index).trimEnd() : text.trimEnd()
  const previous = index >= 0 ? text.slice(index) : ""
  // Keep the date of a lesson that is already there; only new lessons get today's date.
  const dated = new Map<string, string>()
  for (const line of previous.split("\n")) {
    const match = /^- \[learned (\d{4}-\d{2}-\d{2})\] (.+)$/.exec(line.trim())
    if (match) dated.set(match[2], match[1])
  }
  const bullets = lessons.map((lesson) => `- [learned ${dated.get(lesson) ?? date}] ${lesson}`)
  const next = `${head}\n\n${HEADING}\n${NOTE}\n${bullets.join("\n")}\n`
  if (next === text) return false
  mkdirSync(path.dirname(file), { recursive: true })
  const temp = `${file}.${process.pid}.tmp`
  writeFileSync(temp, next, "utf8")
  renameSync(temp, file)
  return true
}
