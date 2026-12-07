import { existsSync, readFileSync, statSync } from "node:fs"
import path from "node:path"

export interface ToolGroupStatus {
  key: string
  enabled: boolean
}

const GROUP_ORDER = ["terminal", "browser", "web_search", "filesystem", "memory", "skills", "plugins", "mcp", "goals", "control", "models", "computer"]
const identityFileCache = new Map<string, { signature: string; content: string }>()

interface IdentityFile {
  file: string
  label: string
  required: boolean
}

interface ResolvedIdentityFile {
  path: string
  signature: string
}

function normalizeSpecialistId(value: string | undefined): string {
  const candidate = value?.trim().toLowerCase() ?? ""
  // Identity ids become path segments. Reject separators and traversal rather
  // than allowing a caller/environment value to escape the identity directory.
  return /^[a-z0-9][a-z0-9_-]{0,63}$/.test(candidate) ? candidate : "miki"
}

/** Everything the agent knows about itself lives in these plain-text files; the code only loads them. */
function identityFilesFor(specialistId: string): IdentityFile[] {
  return [
    { file: "SOUL.txt", label: "SOUL.txt", required: true },
    { file: "TOOLS.txt", label: "TOOLS.txt", required: false },
    { file: "AGENTS.txt", label: "AGENTS.txt", required: false },
    { file: path.join("agents", specialistId, "AGENTS.txt"), label: `agents/${specialistId}/AGENTS.txt`, required: false },
    { file: "USER.txt", label: "USER.txt", required: false },
    { file: path.join("memory", "environment.txt"), label: "memory/environment.txt", required: false },
  ]
}

/** Resolve each file independently so a partially populated primary directory
 * does not hide valid files in a configured fallback directory. */
function resolveIdentityFile(dirs: string[], file: string): ResolvedIdentityFile | undefined {
  for (const dir of dirs) {
    const candidate = path.join(dir, file)
    try {
      if (!existsSync(candidate)) continue
      const stat = statSync(candidate)
      if (!stat.isFile()) continue
      return {
        path: candidate,
        signature: `${candidate}:${stat.mtimeMs}:${stat.ctimeMs}:${stat.size}`,
      }
    } catch {
      // Try the next configured identity directory.
    }
  }
  return undefined
}

function readIdentityFiles(dirs: string[], specialistId = "miki"): string {
  const usableDirs = dirs.map((dir) => dir.trim()).filter(Boolean)
  if (!usableDirs.length) return ""

  const files = identityFilesFor(normalizeSpecialistId(specialistId))
  const resolved = files.map((entry) => ({ entry, resolved: resolveIdentityFile(usableDirs, entry.file) }))
  const signature = resolved
    .map(({ entry, resolved: item }) => `${entry.file}:${item?.signature ?? "missing"}`)
    .join("|")
  const cacheKey = `${usableDirs.join("\0")}\0${normalizeSpecialistId(specialistId)}`
  const cached = identityFileCache.get(cacheKey)
  if (cached?.signature === signature) return cached.content

  const parts: string[] = []
  const missingRequired: string[] = []
  for (const { entry, resolved: item } of resolved) {
    if (!item) {
      if (entry.required) missingRequired.push(entry.file)
      continue
    }
    try {
      const raw = readFileSync(item.path, "utf8")
        .replace(/<!--[\s\S]*?-->/g, "")
        .replace(/\n{3,}/g, "\n\n")
        .trim()
      if (raw) parts.push(`# ${entry.label}\n${raw}`)
      else if (entry.required) missingRequired.push(entry.file)
    } catch {
      // An unreadable optional/overridden file must not prevent the remaining
      // core instructions from reaching the model.
      if (entry.required) missingRequired.push(entry.file)
    }
  }

  if (missingRequired.length) {
    parts.push(`[Missing identity file(s): ${missingRequired.join(", ")}. Do not invent an identity or owner preferences.]`)
  }

  const content = parts.join("\n\n")
  identityFileCache.set(cacheKey, { signature, content })
  if (identityFileCache.size > 64) identityFileCache.clear()
  return content
}

/**
 * Build the identity prefix for each model run. Who the agent is, what it does and how it works is
 * written in the text files under `identity/` (see identityFilesFor); this function only adds what
 * can change at run time: which tool groups are on, the live autonomy status and the configured persona.
 */
export function buildIdentityContext(input: {
  groups: ToolGroupStatus[]
  persona?: string
  identityDirs?: string[]
  specialistId?: string
  /** Snapshot from the live supervisor; omitted means runtime state is unknown, not disabled. */
  autonomyRuntimeContext?: string
  /** Hard character budget so identity + live state stay compact. */
  maxChars?: number
}): string {
  const status = new Map(input.groups.map((group) => [group.key, group.enabled]))
  const known = GROUP_ORDER.filter((key) => status.has(key))
  const on = known.filter((key) => status.get(key))
  const off = known.filter((key) => !status.get(key))
  const specialistId = normalizeSpecialistId(input.specialistId)

  const live: string[] = ["# Live state"]
  if (known.length) live.push(`Tool groups on: ${on.join(", ") || "none"}. Off: ${off.join(", ") || "none"}. Do not bypass an off group.`)
  live.push(input.autonomyRuntimeContext?.trim() || "Autonomy status: unknown in this run.")
  const liveBlock = live.join("\n")

  const persona = input.persona?.trim()
  const personaBlock = persona ? `# Persona\n${persona}` : ""

  const files = readIdentityFiles(input.identityDirs ?? [], specialistId)
    || "[No identity files found. Do not invent an identity or owner preferences.]"

  const maxChars = Math.max(400, input.maxChars ?? 2_400)
  const fixedLen = liveBlock.length + (personaBlock ? personaBlock.length + 2 : 0) + 2
  const filesBudget = Math.max(250, maxChars - fixedLen)
  const boundedFiles = files.length > filesBudget
    ? `${files.slice(0, Math.max(0, filesBudget - 24)).trimEnd()}\n…[identity trimmed]`
    : files

  return [boundedFiles, liveBlock, personaBlock].filter(Boolean).join("\n\n")
}
