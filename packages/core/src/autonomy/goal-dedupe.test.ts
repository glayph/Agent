import { describe, expect, it } from "@jest/globals";
import { duplicateCandidates, findDuplicateGoal } from "./goal-dedupe.js";

const GOALS = [
  { id: 1, status: "pending", title: "Audit project security" },
  { id: 2, status: "active", title: "ড্যাশবোর্ডের লেআউট ঠিক করা" },
  { id: 3, status: "completed", title: "login এর bug fix করা" },
];
const says = (value: unknown) => async () => JSON.stringify(value);

describe("findDuplicateGoal", () => {
  it("matches an exact title without a model", async () => {
    expect((await findDuplicateGoal("audit  PROJECT security", GOALS))?.id).toBe(1);
  });

  it.each([
    ["প্রজেক্টের নিরাপত্তা যাচাই করো", 1],
    ["Repair the dashboard layout", 2],
    ["Login bug ঠিক করো", 3],
  ])("accepts a certain model verdict across languages: %s", async (title, id) => {
    expect((await findDuplicateGoal(title, GOALS, says({ duplicate_of: id, certain: true })))?.id).toBe(id);
  });

  it("keeps the goal when the model is unsure, wrong, unavailable or broken", async () => {
    const judges = [
      says({ duplicate_of: 1, certain: false }),
      says({ duplicate_of: 99, certain: true }),
      says({ duplicate_of: null, certain: true }),
      async () => "not json",
      async () => { throw new Error("offline"); },
      undefined,
    ];
    for (const judge of judges) expect(await findDuplicateGoal("Review project security", GOALS, judge)).toBeUndefined();
  });

  it("offers open goals before closed ones", () => {
    expect(duplicateCandidates("login এর bug", GOALS).at(-1)?.id).toBe(3);
  });
});
