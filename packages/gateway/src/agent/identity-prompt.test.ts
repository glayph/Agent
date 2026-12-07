import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { buildIdentityContext } from "./identity-prompt.js";

function tempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "miki-identity-prompt-"));
}

describe("identity prompt", () => {
  it("loads SOUL and adaptive AGENTS preferences and refreshes its cache after edits", () => {
    const dir = tempDir();
    const input = { groups: [{ key: "filesystem", enabled: true }], identityDirs: [dir] };
    try {
      fs.writeFileSync(path.join(dir, "SOUL.txt"), "stable core identity");
      fs.writeFileSync(path.join(dir, "TOOLS.txt"), "live tool discovery guide");
      fs.writeFileSync(path.join(dir, "AGENTS.txt"), "adaptive execution preferences");
      expect(buildIdentityContext(input)).toContain("stable core identity");
      expect(buildIdentityContext(input)).toContain("live tool discovery guide");
      expect(buildIdentityContext(input)).toContain("adaptive execution preferences");
      expect(buildIdentityContext(input)).not.toContain("ignore or adjust preferences that do not fit");

      fs.writeFileSync(path.join(dir, "AGENTS.txt"), "updated adaptive preferences with a changed signature");
      expect(buildIdentityContext(input)).toContain("updated adaptive preferences with a changed signature");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("loads only the matching specialist override", () => {
    const dir = tempDir();
    const roleDir = path.join(dir, "agents", "forge");
    fs.mkdirSync(roleDir, { recursive: true });
    fs.writeFileSync(path.join(dir, "AGENTS.txt"), "global rules");
    fs.writeFileSync(path.join(roleDir, "AGENTS.txt"), "forge-only rules");
    try {
      const forge = buildIdentityContext({ groups: [], identityDirs: [dir], specialistId: "forge" });
      const miki = buildIdentityContext({ groups: [], identityDirs: [dir], specialistId: "miki" });
      expect(forge).toContain("forge-only rules");
      expect(miki).not.toContain("forge-only rules");
      expect(miki).toContain("global rules");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("falls back per file when the primary identity directory is incomplete", () => {
    const primary = tempDir();
    const fallback = tempDir();
    fs.writeFileSync(path.join(primary, "SOUL.txt"), "primary soul");
    fs.writeFileSync(path.join(fallback, "AGENTS.txt"), "fallback agent rules");
    try {
      const context = buildIdentityContext({ groups: [], identityDirs: [primary, fallback] });
      expect(context).toContain("primary soul");
      expect(context).toContain("fallback agent rules");
    } finally {
      fs.rmSync(primary, { recursive: true, force: true });
      fs.rmSync(fallback, { recursive: true, force: true });
    }
  });

  it("rejects path-like specialist ids and reports live tool-group state without hardcoded prose", () => {
    const dir = tempDir();
    fs.mkdirSync(path.join(dir, "agents", "miki"), { recursive: true });
    fs.writeFileSync(path.join(dir, "AGENTS.txt"), "global rules");
    fs.writeFileSync(path.join(dir, "agents", "miki", "AGENTS.txt"), "miki profile");
    try {
      const context = buildIdentityContext({
        groups: [{ key: "computer", enabled: false }, { key: "models", enabled: true }],
        identityDirs: [dir],
        specialistId: "../../outside",
      });
      expect(context).toContain("global rules");
      expect(context).toContain("miki profile");
      expect(context).toContain("Tool groups on: models. Off: computer.");
      // Everything about who the agent is comes from the markdown files, not from the code.
      expect(context).not.toContain("CORE IDENTITY AND RUNTIME-INTEGRITY CONTRACT");
      expect(context).not.toContain("Computer use (computer_*)");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("injects the live autonomy snapshot and does not infer missing status", () => {
    const dir = tempDir();
    try {
      const live = buildIdentityContext({
        groups: [],
        identityDirs: [dir],
        autonomyRuntimeContext: "LIVE AUTONOMY RUNTIME STATUS\nSupervisor loop: RUNNING\nScheduled tasks: 2",
      });
      expect(live).toContain("Supervisor loop: RUNNING");
      expect(buildIdentityContext({ groups: [], identityDirs: [dir] })).toContain("Autonomy status: unknown in this run.");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("loads the agent's own environment notes and persona when present", () => {
    const dir = tempDir();
    fs.mkdirSync(path.join(dir, "memory"), { recursive: true });
    fs.writeFileSync(path.join(dir, "memory", "environment.md"), "Windows 11, Chrome installed");
    try {
      const context = buildIdentityContext({ groups: [], identityDirs: [dir], persona: "calm and short" });
      expect(context).toContain("Windows 11, Chrome installed");
      expect(context).toContain("calm and short");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  // The background supervisor clips each file, and a local model has a small context window:
  // the shipped files must stay short, simple and describe a Computer Operator.
  const shippedIdentity = path.join(process.cwd(), "identity");
  const shippedIt = fs.existsSync(path.join(shippedIdentity, "SOUL.txt")) ? it : it.skip;
  shippedIt("ships short identity files that describe a Computer Operator who delegates coding", () => {
    const read = (name: string) => fs.readFileSync(path.join(shippedIdentity, name), "utf8");
    const soul = read("SOUL.txt");
    const tools = read("TOOLS.txt");
    const agents = read("AGENTS.txt");
    const user = read("USER.txt");
    expect(soul.length + tools.length + agents.length + user.length).toBeLessThanOrEqual(9000);
    expect(soul).toContain("Computer Operator");
    expect(soul).toContain("not a coding agent");
    expect(tools).toContain("delegate_coding_agent");
    expect(agents).toContain("Coding work goes to a coding agent");
    expect(agents).toContain("Check my own work");
    expect(user).toContain("autonomous end-to-end execution");
    expect(fs.existsSync(path.join(shippedIdentity, "IDENTITY.md"))).toBe(false);
    const context = buildIdentityContext({ groups: [], identityDirs: [shippedIdentity] });
    expect(context).toContain("# TOOLS.txt");
    expect(context).not.toContain("Missing identity file");
  });

  it("says so when identity files are missing instead of inventing an identity", () => {
    const dir = tempDir();
    try {
      const context = buildIdentityContext({ groups: [], identityDirs: [dir] });
      expect(context).toContain("Missing identity file(s): SOUL.txt");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
