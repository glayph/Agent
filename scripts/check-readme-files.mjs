#!/usr/bin/env node
// Fails when README.md tells the reader to use a repository file that does not exist (for example `cp config/.env.example .env`).
import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const readme = readFileSync(path.join(root, "README.md"), "utf8")
const candidates = new Set()
for (const match of readme.matchAll(/`([A-Za-z0-9_./-]+\/[A-Za-z0-9_.-]+\.[A-Za-z0-9]+)`/g)) candidates.add(match[1])
for (const match of readme.matchAll(/\bcp\s+([A-Za-z0-9_./-]+)\s/g)) candidates.add(match[1])
const missing = [...candidates].filter((file) => !file.startsWith("http") && !file.startsWith("/") && !file.startsWith("~") && !existsSync(path.join(root, file)))
// Paths created at runtime (data, logs, build output) are not repository files.
const runtimeOnly = /^(data|logs|dist|build|node_modules|\.miki|release)\//
const real = missing.filter((file) => !runtimeOnly.test(file) && !file.includes("*"))
if (real.length) {
  console.error(`README.md references files that do not exist:\n${real.map((file) => `  - ${file}`).join("\n")}`)
  process.exit(1)
}
console.log(`README.md file references OK (${candidates.size} checked).`)
