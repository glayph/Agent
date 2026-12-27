import { spawnSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import process from "node:process"

const root = path.resolve(new URL("..", import.meta.url).pathname)
const npm = process.platform === "win32" ? "npm.cmd" : "npm"

function run(args, label) {
  console.log(`[miki] ${label}`)
  const result = spawnSync(npm, args, { cwd: root, stdio: "inherit", env: process.env })
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status ?? 1)
}

const major = Number(process.versions.node.split(".")[0])
if (!Number.isFinite(major) || major < 22) {
  console.error(`[miki] Node.js 22 or newer is required. Found ${process.version}.`)
  process.exit(1)
}

if (!fs.existsSync(path.join(root, "package-lock.json"))) {
  console.error("[miki] package-lock.json is missing; run this command from the Miki project root.")
  process.exit(1)
}

run(["install"], "Installing dependencies")
run(["run", "build:all"], "Building Miki, the dashboard, and CLI")
console.log("\n[miki] Setup complete.")
console.log("[miki] Start the dashboard with: npm run dev")
console.log("[miki] Or use: npm run quickstart")
