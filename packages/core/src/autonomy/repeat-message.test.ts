import { describe, expect, it } from "@jest/globals";
import { isRepeatMessage } from "./autonomous-supervisor.js";

describe("isRepeatMessage", () => {
  it("catches the same update with punctuation or one word changed", () => {
    expect(isRepeatMessage("The nightly backup finished and all files are safe.", "The nightly backup finished, and all your files are safe")).toBe(true);
    expect(isRepeatMessage("আজকের ব্যাকআপ শেষ হয়েছে, সব ফাইল নিরাপদ আছে।", "আজকের ব্যাকআপ শেষ হয়েছে সব ফাইল নিরাপদ আছে")).toBe(true);
  });
  it("keeps updates that differ in numbers or content", () => {
    expect(isRepeatMessage("Build 12 failed in the gateway tests", "Build 13 failed in the gateway tests")).toBe(false);
    expect(isRepeatMessage("The backup finished", "The download failed")).toBe(false);
  });
});
