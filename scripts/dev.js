import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, "..");

function loadDotEnv(filePath) {
  if (!fs.existsSync(filePath)) return;
  let content = "";
  try {
    content = fs.readFileSync(filePath, "utf8");
  } catch {
    return;
  }
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const match = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match) continue;
    const key = match[1];
    let value = match[2].trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!value || process.env[key] !== undefined) continue;
    process.env[key] = value;
  }
}

loadDotEnv(path.join(projectRoot, ".env"));
loadDotEnv(path.join(projectRoot, "config", ".env"));

process.env.GATEWAY_HOST = process.env.GATEWAY_HOST || "0.0.0.0";
process.env.GATEWAY_PORT = process.env.PORT || process.env.GATEWAY_PORT || "3000";
if (process.env.MIKI_ALLOW_REMOTE_SETUP === undefined) {
  process.env.MIKI_ALLOW_REMOTE_SETUP = "1";
}

const requiredOutputs = [
  path.join(projectRoot, "packages/config/dist/index.js"),
  path.join(projectRoot, "packages/memory/dist/file-memory/index.js"),
  path.join(projectRoot, "packages/core/dist/api/index.js"),
  path.join(projectRoot, "packages/gateway/dist/index.js"),
  path.join(projectRoot, "packages/ui/frontend/dist/index.html"),
];

const missingOutput = requiredOutputs.some((file) => !fs.existsSync(file));
if (missingOutput) {
  console.log("[miki] Building workspaces before starting server...");
  const buildResult = spawnSync("npm", ["run", "build"], {
    cwd: projectRoot,
    stdio: "inherit",
    env: process.env,
  });
  if (buildResult.status !== 0) {
    process.exit(buildResult.status ?? 1);
  }
}

const gatewayEntry = path.join(projectRoot, "packages/gateway/dist/index.js");
const child = spawn(process.execPath, [gatewayEntry], {
  cwd: projectRoot,
  stdio: "inherit",
  env: process.env,
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    if (!child.killed) {
      child.kill(signal);
    }
  });
}

child.on("exit", (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 0);
});
