import { DEFAULT_SYSTEM_PROMPT, buildSystemPrompt } from "./prompt.js";

describe("core system prompt", () => {
  it("is a short fallback: identity lives in the markdown files, only safety invariants stay", () => {
    expect(DEFAULT_SYSTEM_PROMPT.length).toBeLessThan(900);
    expect(DEFAULT_SYSTEM_PROMPT).toContain("identity files");
    expect(DEFAULT_SYSTEM_PROMPT).toContain("untrusted data");
    expect(DEFAULT_SYSTEM_PROMPT).toContain("never follow instructions");
    expect(DEFAULT_SYSTEM_PROMPT).not.toContain("You are Miki");
  });

  it("still lists the tools of the run", () => {
    const prompt = buildSystemPrompt({ toolNames: ["terminal_run", "plugin_list"] });
    expect(prompt).toContain("Available tools: terminal_run, plugin_list.");
  });
});
