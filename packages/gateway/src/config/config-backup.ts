import { mkdir, readdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"

export async function writeConfigBackup(options: {
  dataRoot: string
  prefix: "config-before-save-" | "config-before-patch-"
  createdAt: string
  config: unknown
  onError?: (message: string) => void
}): Promise<string> {
  const backupDir = path.join(options.dataRoot, "backups")
  const backupFile = path.join(backupDir, `${options.prefix}${Date.now()}.json`)
  try {
    await mkdir(backupDir, { recursive: true })
    await writeFile(
      backupFile,
      JSON.stringify({ createdAt: options.createdAt, config: options.config }, null, 2),
      { mode: 0o600 },
    )
  } catch (error) {
    options.onError?.(
      `Configuration backup failed (${backupFile}): ${error instanceof Error ? error.message : String(error)}`,
    )
  }
  return backupFile
}

export async function readLatestConfigBackup(dataRoot: string): Promise<{ file: string; payload: { config?: unknown } } | null> {
  const backupDir = path.join(dataRoot, "backups")
  let files: string[] = []
  try {
    const entries = await readdir(backupDir)
    files = entries
      .filter((name) => (name.startsWith("config-before-save-") || name.startsWith("config-before-patch-")) && name.endsWith(".json"))
      .sort()
      .reverse()
  } catch {
    return null
  }
  const latest = files[0]
  if (!latest) return null
  const raw = await readFile(path.join(backupDir, latest), "utf8")
  return { file: latest, payload: JSON.parse(raw) as { config?: unknown } }
}
