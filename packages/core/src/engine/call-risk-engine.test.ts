import { describe, expect, it, jest } from "@jest/globals";
import { AgentEngine } from "./agent-engine.js";
import { ToolRegistry } from "./tool-registry.js";
import { scriptedLLM } from "./__tests__/scripted-llm.js";
import type { EngineTool } from "./types.js";

async function run(judge: () => Promise<string>, requireConfirmDestructive: boolean) {
  const execute = jest.fn(() => ({ ok: true }));
  const tool: EngineTool = {
    name: "computer_invoke", description: "press a control", risk: "config_write", approval: "auto",
    parameters: { type: "object", properties: { name: { type: "string" } }, additionalProperties: false },
    execute,
  };
  const registry = new ToolRegistry();
  registry.registerAll([tool]);
  const llm = scriptedLLM([{ calls: [{ name: "computer_invoke", args: { name: "মুছুন" } }] }, { text: "done" }]);
  const engine = new AgentEngine({
    llm: llm.client, tools: registry, judgeRisk: judge,
    conversationalApprovals: true, approvalSettings: () => ({ requireConfirmDestructive }),
  });
  await engine.run({ history: [{ role: "user", content: "ফাইলটা মুছে দাও" }], plan: false });
  return execute;
}

describe("engine call-risk gate", () => {
  it.each([
    ["the model says dangerous", async () => '{"dangerous":true}'],
    ["the judge fails", async () => { throw new Error("offline"); }],
  ])("does not run the action when %s", async (_name, judge) => {
    expect(await run(judge, true)).not.toHaveBeenCalled();
  });

  it("runs it when judged safe, or when the owner turned confirmation off", async () => {
    expect(await run(async () => '{"dangerous":false}', true)).toHaveBeenCalled();
    expect(await run(async () => '{"dangerous":true}', false)).toHaveBeenCalled();
  });
});
