import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "@jest/globals";
import { computerScreenshotToolResult, MAX_SAVED_COMPUTER_SCREENSHOTS } from "./tool-image-result.js";

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

describe("computer screenshot retention", () => {
  it("keeps a bounded number of captures and leaves other files alone", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "shots-"));
    fs.writeFileSync(path.join(dir, "mine.png"), "x");
    for (let i = 0; i < MAX_SAVED_COMPUTER_SCREENSHOTS + 5; i++) {
      computerScreenshotToolResult(JSON.stringify({ ok: true, data: { screenshot: PNG } }), dir);
    }
    const names = fs.readdirSync(dir);
    expect(names.filter((n) => n.startsWith("computer_"))).toHaveLength(MAX_SAVED_COMPUTER_SCREENSHOTS);
    expect(names).toContain("mine.png");
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
