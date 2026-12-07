import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { resolveIdentityDir, syncLearnedLessons } from "./learned-lessons.js";

function tempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "miki-lessons-"));
}

const AGENTS = "# How I work\n\nBe careful.\n\n## Agent-Proposed Additions\n<!-- old note -->\n";

describe("learned lessons", () => {
  it("writes lessons under the Additions heading and keeps the rest of the file", () => {
    const dir = tempDir();
    try {
      fs.writeFileSync(path.join(dir, "AGENTS.txt"), AGENTS);
      const changed = syncLearnedLessons(dir, "- Check the file exists before saying it is saved.\n- Open the page after clicking submit.", { now: () => new Date("2026-11-26T00:00:00Z") });
      expect(changed).toBe(true);
      const text = fs.readFileSync(path.join(dir, "AGENTS.txt"), "utf8");
      expect(text).toContain("Be careful.");
      expect(text).toContain("- [learned 2026-11-26] Check the file exists before saying it is saved.");
      expect(text).toContain("- [learned 2026-11-26] Open the page after clicking submit.");
      expect(text.match(/## Agent-Proposed Additions/g)).toHaveLength(1);
      expect(text).not.toContain("old note");
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });

  it("is idempotent, keeps the date of an existing lesson, and caps the list", () => {
    const dir = tempDir();
    try {
      fs.writeFileSync(path.join(dir, "AGENTS.txt"), AGENTS);
      syncLearnedLessons(dir, "- first lesson", { now: () => new Date("2026-11-20T00:00:00Z") });
      expect(syncLearnedLessons(dir, "- first lesson", { now: () => new Date("2026-11-20T00:00:00Z") })).toBe(false);
      syncLearnedLessons(dir, "- first lesson\n- second lesson", { now: () => new Date("2026-11-26T00:00:00Z") });
      const text = fs.readFileSync(path.join(dir, "AGENTS.txt"), "utf8");
      expect(text).toContain("- [learned 2026-11-20] first lesson");
      expect(text).toContain("- [learned 2026-11-26] second lesson");

      const many = Array.from({ length: 12 }, (_, index) => `- lesson number ${index} ${"x".repeat(400)}`).join("\n");
      syncLearnedLessons(dir, many, { maxLines: 3, maxChars: 50 });
      const capped = fs.readFileSync(path.join(dir, "AGENTS.txt"), "utf8").split("\n").filter((line) => line.startsWith("- [learned"));
      expect(capped).toHaveLength(3);
      expect(capped.every((line) => line.length < 80)).toBe(true);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });

  it("changes nothing when there is nothing learned or no AGENTS.txt", () => {
    const dir = tempDir();
    try {
      expect(syncLearnedLessons(dir, "- a lesson")).toBe(false);
      fs.writeFileSync(path.join(dir, "AGENTS.txt"), AGENTS);
      expect(syncLearnedLessons(dir, "   ")).toBe(false);
      expect(fs.readFileSync(path.join(dir, "AGENTS.txt"), "utf8")).toBe(AGENTS);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });

  it("adds the heading when the file has none, and finds the identity directory", () => {
    const root = tempDir();
    try {
      fs.mkdirSync(path.join(root, "identity"));
      fs.writeFileSync(path.join(root, "identity", "AGENTS.txt"), "# Rules\n");
      const dir = resolveIdentityDir(root);
      expect(dir).toBe(path.join(root, "identity"));
      expect(resolveIdentityDir(root, "missing")).toBe(path.join(root, "identity"));
      syncLearnedLessons(dir!, "- remember this");
      expect(fs.readFileSync(path.join(dir!, "AGENTS.txt"), "utf8")).toContain("## Agent-Proposed Additions");
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });
});
