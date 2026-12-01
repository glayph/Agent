import { resolveToolSchemaDescriptionLimit } from "./tool-schema-budget.js";

describe("tool schema description budget", () => {
  it("keeps a useful minimum for small context windows", () => {
    expect(resolveToolSchemaDescriptionLimit(2_048)).toBe(420);
    expect(resolveToolSchemaDescriptionLimit(8_192)).toBe(655);
  });

  it("allocates more schema detail to large local context windows", () => {
    expect(resolveToolSchemaDescriptionLimit(32_000)).toBe(2_560);
    expect(resolveToolSchemaDescriptionLimit(100_000)).toBe(8_000);
    expect(resolveToolSchemaDescriptionLimit(200_000)).toBe(12_000);
  });

  it("uses the bounded maximum when the context size is unknown", () => {
    expect(resolveToolSchemaDescriptionLimit()).toBe(12_000);
    expect(resolveToolSchemaDescriptionLimit(Number.NaN)).toBe(12_000);
  });
});
