#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const [rootDir, version] = process.argv.slice(2);
if (!rootDir || !version) {
  console.error(
    "Usage: node scripts/validate-release-assets.mjs <directory> <version>",
  );
  process.exit(2);
}

const expected = [
  "Agent-Miki-Windows-x64-Setup.exe",
  "Agent-Miki-Windows-x64-Portable.zip",
  "Agent-Miki-Linux-x64.deb",
  "Agent-Miki-Linux-x64-Portable.tar.gz",
  "Agent-Miki-Linux-ARM64.deb",
  "Agent-Miki-Linux-ARM64-Portable.tar.gz",
  "SHA256SUMS",
].sort();

function filesUnder(directory) {
  const result = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const target = path.join(directory, entry.name);
    if (entry.isDirectory()) result.push(...filesUnder(target));
    else if (entry.isFile()) result.push(target);
  }
  return result;
}

function sha256(file) {
  return crypto
    .createHash("sha256")
    .update(fs.readFileSync(file))
    .digest("hex");
}

function fail(message) {
  console.error("Release asset validation failed: " + message);
  process.exit(1);
}

if (!fs.existsSync(rootDir)) fail("directory does not exist: " + rootDir);
const files = filesUnder(rootDir);
const actual = files.map((file) => path.basename(file)).sort();

if (
  actual.length !== expected.length ||
  actual.some((name, index) => name !== expected[index])
) {
  fail(
    "expected exactly " +
      expected.length +
      " release assets. Found:\n" +
      actual.join("\n"),
  );
}

const byName = new Map(files.map((file) => [path.basename(file), file]));
const manifestName = "SHA256SUMS";
const manifest = fs
  .readFileSync(byName.get(manifestName), "utf8")
  .trim()
  .split(/\r?\n/)
  .filter(Boolean);

const packageAssets = expected.filter((name) => name !== manifestName);
if (manifest.length !== packageAssets.length) {
  fail("SHA256SUMS must contain exactly one checksum for each of the six packages");
}

const checked = new Set();
for (const line of manifest) {
  const match = line.match(/^([a-f0-9]{64})\s+(.+)$/);
  if (!match) fail("invalid checksum entry: " + line);

  const assetName = path.basename(match[2].trim());
  if (!byName.has(assetName) || assetName === manifestName) {
    fail("checksum references an unknown asset: " + assetName);
  }
  if (checked.has(assetName)) fail("duplicate checksum entry: " + assetName);
  if (sha256(byName.get(assetName)) !== match[1]) {
    fail("checksum mismatch for " + assetName);
  }
  checked.add(assetName);
}

const unchecked = packageAssets.filter((name) => !checked.has(name));
if (unchecked.length) fail("missing checksums for: " + unchecked.join(", "));

console.log(
  "PASS release assets: 6 installation packages, 1 combined SHA256SUMS, no duplicates (" +
    version +
    ")",
);
