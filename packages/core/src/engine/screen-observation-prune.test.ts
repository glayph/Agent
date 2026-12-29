import { describe, expect, it } from "@jest/globals";
import { AgentEngine } from "./agent-engine.js";
import { ToolRegistry } from "./tool-registry.js";
import { scriptedLLM } from "./__tests__/scripted-llm.js";

describe("superseded screen observations", () => {
  it("keeps only the previous and latest UI tree in context", async () => {
    let n = 0;
    const registry = new ToolRegistry();
    registry.register({
      name: "computer_observe", description: "observe", risk: "read", approval: "auto", repeatSafe: true,
      parameters: { type: "object", properties: {}, additionalProperties: true },
      execute: () => `UI-TREE-${++n}`,
    });
    const llm = scriptedLLM([
      ...[1, 2, 3, 4].map((i) => ({ calls: [{ name: "computer_observe", args: { i }, id: `o${i}` }] })),
      { text: "done" },
    ]);
    const engine = new AgentEngine({ llm: llm.client, tools: registry });
    await engine.run({ history: [{ role: "user", content: "look" }] });
    const sent = JSON.stringify(llm.requests.at(-1)!.messages.filter((m) => m.role === "tool"));
    expect(sent).not.toContain("UI-TREE-1");
    expect(sent).not.toContain("UI-TREE-2");
    expect(sent).toContain("UI-TREE-3");
    expect(sent).toContain("UI-TREE-4");
  });
});
