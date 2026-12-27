import { spawn, spawnSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import process from "node:process"

const root = path.resolve(new URL("..", import.meta.url).pathname)
const npm = process.platform === "win32" ? "npm.cmd" : "npm"
const required = [
  "node_modules",
  "packages/config/dist/index.js",
  "packages/memory/dist/file-memory/index.js",
  "packages/core/dist/api/index.js",
  "packages/gateway/dist/index.js",
  "packages/ui/frontend/dist/index.html",
]

if (required.some((relative) => !fs.existsSync(path.join(root, relative)))) {
  console.log("[miki] First run detected; running setup before starting the dashboard.")
  const setup = spawnSync(npm, ["run", "setup"], { cwd: root, stdio: "inherit", env: process.env })
  if (setup.error) throw setup.error
  if (setup.status !== 0) process.exit(setup.status ?? 1)
}

const port = Number(process.env.PORT || process.env.GATEWAY_PORT || 3000)
console.log(`[miki] Starting dashboard at http://localhost:${port}`)
const child = spawn(npm, ["run", "dev"], { cwd: root, stdio: "inherit", env: process.env })
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal))
child.on("exit", (code, signal) => process.exit(signal ? 1 : code ?? 0))
