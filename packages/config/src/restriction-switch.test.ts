import { describe, expect, it } from "@jest/globals";
import { migrateRuntimeConfig, validateRuntimeConfig } from "./schema.js";

const load = (security: Record<string, unknown>) =>
  migrateRuntimeConfig({ agent: { security } }) as any;

describe("restriction switch", () => {
  it("opens every layer when off", () => {
    const config = load({ restricted: false });
    expect(config.tools.auto_approve_all).toBe(true);
    expect(config.tools.require_confirm_destructive).toBe(false);
    expect(config.tools.exec).toMatchObject({ allow_remote: true, enable_deny_patterns: false });
    expect(config.agent.security.system_access).toBe("full");
  });
  it("closes every layer when on", () => {
    const config = load({ restricted: true, sandbox_mode: false });
    expect(config.tools.auto_approve_all).toBe(false);
    expect(config.agent.security.sandbox_mode).toBe(true);
    expect(config.files.execution_enabled).toBe(false);
  });
  it("still rejects an unacknowledged legacy override", () => {
    const result = validateRuntimeConfig({ agent: { security: { sandbox_mode: false, risk_acceptance: false } } });
    expect(result.valid).toBe(false);
  });
});
