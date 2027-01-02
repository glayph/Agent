import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const VERSION = "v0.2.5";
const ASSETS: Record<string, [string, string]> = {
  "linux-x64": ["x86_64-linux.tar.gz", "2116764b99bc084fae3668b68aa535b4cf456e4498845b47493ad4123e83ca36"],
  "linux-arm64": ["aarch64-linux.tar.gz", "24c549a348b1d464e80aa3f643bc0c874b0a2942fb7836c683528028d0fbb190"],
  "darwin-x64": ["x86_64-macos.tar.gz", "9f354cf929a577491d6ba0ef451e07baefffd19d34115330f69a0e463771d6cd"],
  "darwin-arm64": ["aarch64-macos.tar.gz", "fcca31eba4280cd67a2e226ef4b015e432d5c089f78cefd074ad12bbc8e23345"],
  "win32-x64": ["x86_64-windows.zip", "9e56fa1cc1f9e4fb78926f7e9f36c40166b65177541ad7b7fd9645944c49174e"],
};
const FORMATS = new Set(["markdown", "text", "html", "links"]);

let installing: Promise<string> | undefined;

async function install(): Promise<string> {
  const asset = ASSETS[`${process.platform}-${process.arch}`];
  if (!asset) throw new Error("Obscura has no build for this platform; set OBSCURA_PATH to a local binary.");
  const [name, sha256] = asset;
  const root = path.join(os.homedir(), ".miki", "obscura");
  const dir = path.join(root, VERSION);
  const binary = path.join(dir, process.platform === "win32" ? "obscura.exe" : "obscura");
  if (fs.existsSync(binary)) return binary;
  const response = await fetch(`https://github.com/h4ckf0r0day/obscura/releases/download/${VERSION}/obscura-${name}`, { signal: AbortSignal.timeout(180_000) });
  if (!response.ok) throw new Error(`Obscura download failed: HTTP ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (createHash("sha256").update(bytes).digest("hex") !== sha256) throw new Error("Obscura download failed the checksum check.");
  fs.mkdirSync(root, { recursive: true });
  const staging = fs.mkdtempSync(path.join(root, "staging-"));
  try {
    const archive = path.join(staging, name);
    fs.writeFileSync(archive, bytes);
    await run("tar", ["-xf", archive, "-C", staging]);
    fs.rmSync(archive);
    fs.rmSync(dir, { recursive: true, force: true });
    fs.renameSync(staging, dir);
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
  if (process.platform !== "win32") fs.chmodSync(binary, 0o755);
  return binary;
}

export async function obscuraFetch(input: { url?: unknown; format?: unknown; eval?: unknown; selector?: unknown }, signal?: AbortSignal): Promise<{ url: string; content: string; truncated: boolean }> {
  const url = new URL(String(input.url ?? ""));
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("Only http and https URLs are supported.");
  const binary = process.env.OBSCURA_PATH || (await (installing ??= install().finally(() => { installing = undefined; })));
  const format = FORMATS.has(String(input.format)) ? String(input.format) : "markdown";
  const args = ["fetch", url.href, "--dump", format, "--timeout", "45"];
  if (typeof input.selector === "string" && input.selector) args.push(`--selector=${input.selector}`);
  if (typeof input.eval === "string" && input.eval) args.push(`--eval=${input.eval}`);
  const { stdout } = await run(binary, args, { signal, timeout: 60_000, maxBuffer: 10 * 1024 * 1024 });
  const limit = 11_000;
  return { url: url.href, content: stdout.slice(0, limit), truncated: stdout.length > limit };
}
