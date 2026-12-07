import { areGoalTitlesNearDuplicates } from "./goal-dedupe.js";

describe("areGoalTitlesNearDuplicates", () => {
  it("matches exact titles despite case and whitespace differences", () => {
    expect(areGoalTitlesNearDuplicates("Audit   project security", "audit project SECURITY")).toBe(true);
  });

  it("matches clear paraphrases without another model call", () => {
    expect(areGoalTitlesNearDuplicates("Audit project security", "Check project for security vulnerabilities")).toBe(true);
    expect(areGoalTitlesNearDuplicates("Fix TypeScript errors in the app", "Repair TypeScript defects in the app")).toBe(true);
  });

  it("does not collapse distinct goals that share only a broad topic", () => {
    expect(areGoalTitlesNearDuplicates("Review project security", "Review project documentation")).toBe(false);
    expect(areGoalTitlesNearDuplicates("Fix login validation", "Fix dashboard layout")).toBe(false);
  });

  it("does not treat short generic titles as semantic duplicates", () => {
    expect(areGoalTitlesNearDuplicates("Fix login", "Fix profile")).toBe(false);
    expect(areGoalTitlesNearDuplicates("", "Audit project security")).toBe(false);
  });
});
