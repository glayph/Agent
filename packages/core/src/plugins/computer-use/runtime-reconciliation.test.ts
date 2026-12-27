import { ComputerAgent } from "./runtime.js";

describe("Miki v6 ComputerAgent crash reconciliation", () => {
  test("reconcileAfterCrash clears stale cached element IDs and returns JSON snapshot", async () => {
    const agent = new ComputerAgent();
    const res = JSON.parse(await agent.reconcileAfterCrash()) as {
      ok: boolean;
      data?: { action?: string; reconciledAt?: string };
    };
    expect(res.ok).toBe(true);
    expect(res.data?.action).toBe("reconcile");
    expect(typeof res.data?.reconciledAt).toBe("string");
    expect(() => agent.locatorFromArgs({ element_id: "el_stale_1" })).toThrow(/computer_observe first/);
    agent.close();
  });
});
