import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import * as yaml from "js-yaml";
import { validateRuntimeConfig } from "./schema.js";

describe("heartbeat.proactive validation warnings", () => {
  const warningsFor = (proactive: Record<string, unknown>) =>
    validateRuntimeConfig({ heartbeat: { proactive } }).warnings.filter((w) => w.path.startsWith("heartbeat.proactive"));

  it("accepts the settings the supervisor really reads", () => {
    expect(warningsFor({ enabled: true, foreground_yield_seconds: 15, thinking_level: "medium", curiosity: { enabled: true } })).toEqual([]);
  });

  it("warns about a typo instead of silently ignoring it", () => {
    const warnings = warningsFor({ foreground_yield_second: 5 });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatchObject({ path: "heartbeat.proactive.foreground_yield_second", code: "unknown_proactive_setting" });
  });

  it("warns when a boolean is written as text, because the supervisor would treat it as false", () => {
    const warnings = warningsFor({ double_check: "true" });
    expect(warnings[0]).toMatchObject({ code: "invalid_proactive_setting" });
    expect(warnings[0].message).toMatch(/treated as false/);
  });

  it("warns about non-numeric numbers and bad thinking levels, but allows numeric strings", () => {
    expect(warningsFor({ decision_max_seconds: "soon" })[0]).toMatchObject({ code: "invalid_proactive_setting" });
    expect(warningsFor({ decision_max_seconds: "300" })).toEqual([]);
    expect(warningsFor({ thinking_level: "extreme" })[0].message).toMatch(/off, low, medium, high/);
  });

  it("never turns an old config into an error", () => {
    expect(validateRuntimeConfig({ heartbeat: { proactive: { foreground_yield_second: 5, double_check: "yes" } } }).errors.filter((e) => e.path.startsWith("heartbeat.proactive"))).toEqual([]);
  });

  it("the shipped config/agent.yaml has no unknown or mistyped proactive settings", () => {
    let dir = process.cwd();
    while (!existsSync(path.join(dir, "config", "agent.yaml")) && path.dirname(dir) !== dir) dir = path.dirname(dir);
    const shipped = yaml.load(readFileSync(path.join(dir, "config", "agent.yaml"), "utf8")) as Record<string, unknown>;
    expect(validateRuntimeConfig(shipped).warnings.filter((w) => w.path.startsWith("heartbeat.proactive"))).toEqual([]);
  });
});
