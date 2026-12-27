import fs from "node:fs"
import path from "node:path"
import process from "node:process"

const root = path.resolve(new URL("..", import.meta.url).pathname)
const checks = []
const check = (name, ok, detail) => checks.push({ name, ok, detail })

const nodeMajor = Number(process.versions.node.split(".")[0])
check("Node.js >= 22", nodeMajor >= 22, process.version)
check("package-lock.json", fs.existsSync(path.join(root, "package-lock.json")), "project root")
check("node_modules", fs.existsSync(path.join(root, "node_modules")), "run npm install if missing")

const outputs = [
  "packages/config/dist/index.js",
  "packages/memory/dist/file-memory/index.js",
  "packages/core/dist/api/index.js",
  "packages/gateway/dist/index.js",
  "packages/ui/frontend/dist/index.html",
]
for (const relative of outputs) check(`build: ${relative}`, fs.existsSync(path.join(root, relative)), "run npm run build:all")

const port = Number(process.env.PORT || process.env.GATEWAY_PORT || 3000)
try {
  const response = await fetch(`http://127.0.0.1:${port}/gateway/live`)
  check(`gateway :${port}`, response.ok, `HTTP ${response.status}`)
} catch {
  check(`gateway :${port}`, false, "not running; use npm run dev")
}

for (const item of checks) console.log(`${item.ok ? "PASS" : "FAIL"}  ${item.name} — ${item.detail}`)
const failed = checks.filter((item) => !item.ok)
console.log(`\n[miki] ${checks.length - failed.length}/${checks.length} checks passed.`)
process.exitCode = failed.length ? 1 : 0
