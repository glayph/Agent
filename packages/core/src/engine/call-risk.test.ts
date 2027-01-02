import { describe, expect, it, jest } from "@jest/globals";
import { assessCallRisk, needsCallRiskCheck, type RiskJudge } from "./call-risk.js";

const call = (toolName: string, args: Record<string, unknown>, request = "") => ({ toolName, args, request, intent: "" });

describe("computer call risk", () => {
  it.each([
    ["এই ফাইলটা মুছে ফেলো", "ডিলিট"],
    ["delete this file", "Delete"],
    ["ei file ta delete kore dao", "মুছুন"],
  ])("asks the model, in any language: %s", async (request, label) => {
    const judge = jest.fn<RiskJudge>(async () => '{"dangerous":true}');
    expect(await assessCallRisk(call("computer_invoke", { name: label }, request), judge)).toEqual({ dangerous: true, source: "model" });
    expect(judge.mock.calls[0]![0][1]!.content).toContain(label);
  });

  it("fails closed when the judge errors or answers badly", async () => {
    for (const judge of [async () => { throw new Error("offline"); }, async () => "sure", async () => '{"dangerous":"no"}']) {
      expect(await assessCallRisk(call("computer_click_at", { x: 1, y: 2 }), judge)).toEqual({ dangerous: true, source: "judge_failed" });
    }
  });

  it("does not call the model when structure is enough", async () => {
    const judge = jest.fn<RiskJudge>(async () => '{"dangerous":false}');
    expect((await assessCallRisk(call("computer_screenshot", {}), judge)).dangerous).toBe(false);
    expect((await assessCallRisk(call("computer_terminate_app", { pid: 1 }), judge)).dangerous).toBe(true);
    expect(judge).not.toHaveBeenCalled();
  });

  it("follows the restriction setting", () => {
    expect(needsCallRiskCheck("computer_invoke", "config_write", { requireConfirmDestructive: true })).toBe(true);
    expect(needsCallRiskCheck("computer_invoke", "config_write", { requireConfirmDestructive: false })).toBe(false);
    expect(needsCallRiskCheck("computer_invoke", "config_write", { requireConfirmDestructive: true, autoApproveAll: true })).toBe(false);
    expect(needsCallRiskCheck("terminal_run", "destructive", { requireConfirmDestructive: true })).toBe(false);
  });
});
