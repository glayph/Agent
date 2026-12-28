import { ComputerAgent } from "./runtime.js";

describe("computer_actions", () => {
  test("stops at the first failed step and still returns a result", async () => {
    const agent = new ComputerAgent();
    agent.screenshot = async () => JSON.stringify({ ok: true, data: { width: 1 } });
    const result = JSON.parse(await agent.actions({ actions: [{ action: "wait", milliseconds: 1 }, { action: "format_disk" }, { action: "wait" }] }));
    expect(result.data).toMatchObject({ completed: 1, total: 3, width: 1 });
    expect(result.data.error).toContain("format_disk");
  });

  test("rejects an empty batch", async () => {
    expect(JSON.parse(await new ComputerAgent().actions({ actions: [] })).ok).toBe(false);
  });
});
