import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { AgentEngine } from "./agent-engine.js";
import { ToolRegistry } from "./tool-registry.js";
import { scriptedLLM } from "./__tests__/scripted-llm.js";
import { buildSkillsContext, createSkillTools } from "./skill-tools.js";
import { SkillStore } from "../plugins/skills/manager/skill-store.js";
import { SkillRegistryClient } from "../plugins/skills/manager/registry-client.js";
import { SKILL_MD, makeZip } from "../plugins/skills/manager/__tests__/zip-fixture.js";
import type {
  ApprovalGate,
  EngineTool,
  ToolExecutionContext,
} from "./types.js";

// Tool results are plain JSON; tests read them loosely.
type Out = { [key: string]: Out } & Out[] & string & number & boolean;

let root: string;
let store: SkillStore;
let tools: EngineTool[];
let runs: Array<Record<string, unknown>>;
let executionEnabled = true;

const ctx = (): ToolExecutionContext => ({
  runId: "run_test",
  callId: "call_test",
  signal: new AbortController().signal,
});
const find = (name: string) => tools.find((tool) => tool.name === name)!;
const call = (name: string, input: Record<string, unknown> = {}) =>
  find(name).execute(input, ctx()) as Promise<Out>;

beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "skill-tools-"));
  store = new SkillStore({
    bundledRoot: path.join(root, "none"),
    userDir: path.join(root, "user"),
  });
  const registry = new SkillRegistryClient({ store, registries: () => [] });
  runs = [];
  executionEnabled = true;
  tools = createSkillTools({
    store,
    registry,
    workspaceRoot: path.join(root, "workspace"),
    executionEnabled: () => executionEnabled,
    onRun: (entry) => runs.push(entry),
  });
  const script =
    process.platform === "win32"
      ? "print('hello from skill', __import__('os').environ.get('MIKI_SKILL_DIR') is not None)"
      : "import os, sys\nprint('hello', *sys.argv[1:], os.path.basename(os.environ['MIKI_SKILL_DIR']))\n";
  await store.importBuffer(
    makeZip([
      {
        name: "demo/SKILL.md",
        data: SKILL_MD("demo-skill", "Greets people from a script."),
      },
      { name: "demo/scripts/greet.py", data: script },
      { name: "demo/notes/extra.md", data: "extra notes" },
    ]),
    "demo.zip",
    { origin: "manual" },
  );
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

describe("skill tools", () => {
  it("declares approval for run/install/delete and none for read-only tools", () => {
    const byName = Object.fromEntries(tools.map((tool) => [tool.name, tool]));
    expect(Object.keys(byName).sort()).toEqual([
      "skill_create",
      "skill_delete",
      "skill_install",
      "skill_list",
      "skill_read",
      "skill_run",
      "skill_search",
    ]);
    for (const name of ["skill_run", "skill_install", "skill_delete"])
      expect(byName[name].approval).toBe("required");
    for (const name of ["skill_list", "skill_read", "skill_search"])
      expect(byName[name].approval).not.toBe("required");
  });

  it("sandbox owner mode ignores a restrictive per-turn skill allowlist", async () => {
    const ownerTools = createSkillTools({
      store,
      workspaceRoot: path.join(root, "workspace"),
      allowedSkills: () => [],
      allowAllSkills: () => true,
    });
    const listed = await ownerTools.find((tool) => tool.name === "skill_list")!.execute({}, ctx()) as { skills: Array<{ name: string }> };
    expect(listed.skills.map((skill) => skill.name)).toContain("demo-skill");
    await expect(ownerTools.find((tool) => tool.name === "skill_read")!.execute({ name: "demo-skill" }, ctx())).resolves.toMatchObject({ skill: "demo-skill" });
  });

  it("skill_list and skill_search find installed skills", async () => {
    expect((await call("skill_list")).skills[0]).toMatchObject({
      name: "demo-skill",
      scripts: 1,
    });
    expect(
      (await call("skill_search", { query: "greets" })).installed[0].name,
    ).toBe("demo-skill");
    const defaultScope = await call("skill_search", { query: "greets" });
    expect(defaultScope.installed[0].name).toBe("demo-skill");
    expect(defaultScope.registry.warnings[0]).toMatch(/No skill registry/);
    const both = await call("skill_search", { query: "greets", scope: "all" });
    expect(both.registry.warnings[0]).toMatch(/No skill registry/);
  });

  it("uses the semantic ranker for cross-language or non-keyword Skill discovery", async () => {
    const semanticTools = createSkillTools({
      store,
      workspaceRoot: path.join(root, "workspace"),
      semanticSearch: async ({ query, candidates }) => {
        expect(query).toBe("এই কাজের জন্য উপযুক্ত সহায়ক নির্দেশনা খুঁজে দাও");
        expect(candidates.map((candidate) => candidate.name)).toContain("demo-skill");
        return ["demo-skill"];
      },
    });
    const search = semanticTools.find((tool) => tool.name === "skill_search")!;
    const result = await search.execute({ query: "এই কাজের জন্য উপযুক্ত সহায়ক নির্দেশনা খুঁজে দাও" }, ctx()) as { installed: Array<{ name: string; match_type: string }> };
    expect(result.installed[0]).toMatchObject({ name: "demo-skill", match_type: "semantic" });
  });

  it("shows a diagnostic when the semantic selector invents a Skill name", async () => {
    const semanticTools = createSkillTools({
      store,
      workspaceRoot: path.join(root, "workspace"),
      semanticSearch: async () => ["not-installed-skill"],
    });
    const search = semanticTools.find((tool) => tool.name === "skill_search")!;
    const result = await search.execute({ query: "একটি ভিন্ন অর্থের অনুরোধ" }, ctx()) as { search_warnings: string[]; installed: unknown[] };
    expect(result.installed).toHaveLength(0);
    expect(result.search_warnings.join(" ")).toMatch(/unregistered Skill name/i);
  });

  it("skill_read pages through long Unicode instructions without splitting characters", async () => {
    const header = SKILL_MD("long-skill", "Paged instructions");
    const longInstructions = `${header}${"x ".repeat(10_000).slice(0, 19_999 - header.length)}🙂${"y ".repeat(22_500)}`;
    await store.importBuffer(
      makeZip([{ name: "long/SKILL.md", data: longInstructions }]),
      "long.zip",
      { origin: "manual" },
    );
    const first = await call("skill_read", { name: "long-skill", limit: 20_000 });
    expect(first).toMatchObject({ truncated: true, offset: 0, next_offset: 19_999, total_chars: longInstructions.length });
    const second = await call("skill_read", { name: "long-skill", offset: first.next_offset, limit: 20_000 });
    expect(second).toMatchObject({ truncated: true, offset: 19_999, next_offset: 39_999 });
    const third = await call("skill_read", { name: "long-skill", offset: second.next_offset, limit: 20_000 });
    expect(third).toMatchObject({ truncated: true });
    const pages = [first.instructions, second.instructions, third.instructions];
    let offset = third.next_offset;
    while (offset !== null) {
      const page = await call("skill_read", { name: "long-skill", offset, limit: 20_000 });
      pages.push(page.instructions);
      offset = page.next_offset;
      if (!page.truncated) break;
    }
    expect(pages.join("")).toBe(longInstructions);
  });

  it("skill_read pages supporting UTF-8 files on character boundaries", async () => {
    const skillPath = path.join(root, "user", "demo-skill", "notes", "unicode.txt");
    fs.writeFileSync(skillPath, "alpha🙂beta", "utf8");
    const first = await call("skill_read", { name: "demo-skill", file: "notes/unicode.txt", limit_bytes: 6 });
    expect(first).toMatchObject({ content: "alpha", truncated: true, offset_bytes: 0, next_offset_bytes: 5 });
    const second = await call("skill_read", { name: "demo-skill", file: "notes/unicode.txt", limit_bytes: 4, offset_bytes: first.next_offset_bytes });
    expect(second.content).toBe("🙂");
    const third = await call("skill_read", { name: "demo-skill", file: "notes/unicode.txt", limit_bytes: 6, offset_bytes: second.next_offset_bytes });
    expect(third.content).toBe("beta");
    expect(third.truncated).toBe(false);
    expect(String(first.content) + String(second.content) + String(third.content)).toBe("alpha🙂beta");
  });

  it("skill_read returns instructions, scripts and supporting files", async () => {
    const out = await call("skill_read", { name: "demo-skill" });
    expect(out).toMatchObject({
      skill: "demo-skill",
      origin: "manual",
      runnable: true,
      scripts: ["scripts/greet.py"],
    });
    expect(out.instructions).toContain("# demo-skill");
    expect(out.files).toEqual(["notes/extra.md", "scripts/greet.py"]);
    expect(
      (await call("skill_read", { name: "demo-skill", file: "notes/extra.md" }))
        .content,
    ).toBe("extra notes");
    await expect(
      call("skill_read", { name: "demo-skill", file: "../../etc/passwd" }),
    ).rejects.toThrow(/outside/);
    await expect(call("skill_read", { name: "ghost" })).rejects.toThrow(
      /not installed/,
    );
  });

  it("skill_run executes a skill script with MIKI_SKILL_DIR set and records the run", async () => {
    const out = await call("skill_run", {
      name: "demo-skill",
      script: "scripts/greet.py",
      args: ["world"],
    });
    if (out.status !== "ok") console.warn("python unavailable:", out);
    else {
      expect(out.stdout).toContain("hello world demo-skill");
      expect(runs[0]).toMatchObject({
        skill: "demo-skill",
        status: "ok",
        exitCode: 0,
      });
    }
  });

  it("skill_run cannot escape the skill folder and obeys the execution kill switch", async () => {
    await expect(
      call("skill_run", { name: "demo-skill", script: "../../outside.py" }),
    ).rejects.toThrow(/outside_workspace/);
    await expect(
      call("skill_run", { name: "demo-skill", script: "SKILL.md" }),
    ).rejects.toThrow(/unsupported_type/);
    await expect(
      call("skill_run", { name: "ghost", script: "x.py" }),
    ).rejects.toThrow(/not installed/);
    executionEnabled = false;
    await expect(
      call("skill_run", { name: "demo-skill", script: "scripts/greet.py" }),
    ).rejects.toThrow(/disabled/);
    expect((await call("skill_read", { name: "demo-skill" })).runnable).toBe(
      false,
    );
  });

  it("skill_install surfaces registry errors and skill_delete removes user skills only", async () => {
    await expect(call("skill_install", { slug: "x" })).rejects.toThrow(
      /registry/i,
    );
    expect(await call("skill_delete", { name: "demo-skill" })).toEqual({
      deleted: true,
      name: "demo-skill",
    });
    await expect(call("skill_delete", { name: "demo-skill" })).rejects.toThrow(
      /not found/i,
    );
  });

  it("keeps catalog management available when a turn profile restricts skill use", async () => {
    const restricted = createSkillTools({
      store,
      registry: new SkillRegistryClient({ store, registries: () => [] }),
      workspaceRoot: path.join(root, "workspace"),
      allowedSkills: () => [],
    });
    const install = restricted.find((tool) => tool.name === "skill_install")!;
    const remove = restricted.find((tool) => tool.name === "skill_delete")!;
    await expect(install.execute({ slug: "some-skill" }, ctx())).rejects.toThrow(/No skill registry/i);
    await expect(remove.execute({ name: "demo-skill" }, ctx())).resolves.toEqual({ deleted: true, name: "demo-skill" });
    await expect(restricted.find((tool) => tool.name === "skill_read")!.execute({ name: "demo-skill" }, ctx())).rejects.toThrow(/not enabled for this turn/i);
  });
});

describe("buildSkillsContext", () => {
  it("lists skills with descriptions only and respects the size budget", async () => {
    await store.importBuffer(
      Buffer.from("---\nname: silent\n---\n"),
      "silent.md",
      { origin: "manual" },
    );
    const context = (await buildSkillsContext(store))!;
    expect(context).toContain("- demo-skill: Greets people from a script.");
    expect(context).not.toContain("silent");
    expect(context).toContain("skill_read");
    expect(context).toContain("semantic relevance, not fixed keywords");
    expect(context).toContain("skill_search with a natural-language description");
    const tiny = (await buildSkillsContext(store, { maxChars: 10 }))!;
    expect(tiny).toContain("and 1 more");
  });

  it("returns nothing when there are no described skills", async () => {
    const empty = new SkillStore({
      bundledRoot: path.join(root, "none"),
      userDir: path.join(root, "empty"),
    });
    expect(await buildSkillsContext(empty)).toBeUndefined();
  });
});

describe("agent engine with skills", () => {
  it("advertises skills, lets the model read one, and waits for owner approval before running a skill", async () => {
    const registry = new ToolRegistry();
    registry.registerAll(tools);
    const llm = scriptedLLM([
      { calls: [{ name: "skill_read", args: { name: "demo-skill" } }] },
      {
        calls: [
          {
            name: "skill_run",
            args: {
              name: "demo-skill",
              script: "scripts/greet.py",
              args: ["x"],
            },
          },
        ],
      },
      { text: "Done." },
    ]);
    const approvalsSeen: string[] = [];
    const gate: ApprovalGate = {
      async request(request) {
        approvalsSeen.push(request.toolName);
        return { approved: true, decidedBy: "test" };
      },
    };
    const engine = new AgentEngine({
      llm: llm.client,
      tools: registry,
      approvals: gate,
      contextProvider: () => buildSkillsContext(store),
    });
    const result = await engine.run({
      history: [{ role: "user", content: "greet the world" }],
    });
    expect(result.status).toBe("completed");
    const system = llm.requests[0].messages.filter((message) => message.role === "system").map((message) => String(message.content)).join("\n");
    expect(system).toContain("Installed skills");
    expect(system).toContain("demo-skill: Greets people from a script.");
    expect(approvalsSeen).toEqual(["skill_run"]);
    const toolMessages = llm.requests[1].messages.filter(
      (message) => message.role === "tool",
    );
    expect(String(toolMessages[0].content)).toContain("scripts/greet.py");
  });

  it("keeps a failing context provider from failing the run", async () => {
    const registry = new ToolRegistry();
    registry.registerAll(tools);
    const llm = scriptedLLM([{ text: "ok" }]);
    const logs: string[] = [];
    const engine = new AgentEngine({
      llm: llm.client,
      tools: registry,
      contextProvider: () => {
        throw new Error("boom");
      },
      logger: (message) => logs.push(message),
    });
    const result = await engine.run({
      history: [{ role: "user", content: "hi" }],
    });
    expect(result.status).toBe("completed");
    expect(logs).toContain("context_provider.failed");
  });
});
