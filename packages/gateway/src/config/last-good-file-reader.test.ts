import { mkdtempSync, rmSync, writeFileSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createLastGoodFileReader } from "./last-good-file-reader.js";

describe("createLastGoodFileReader", () => {
  let dir: string;
  let file: string;
  let parseCalls: number;
  const bump = (seconds: number) => { const when = new Date(Date.now() + seconds * 1000); utimesSync(file, when, when); };
  const make = (warnings: string[]) => createLastGoodFileReader<Record<string, unknown>>(file, {
    parse: (text) => { parseCalls += 1; const value = JSON.parse(text); if (!value || typeof value !== "object") throw new Error("not an object"); return value; },
    fallback: () => ({}),
    warn: (message) => warnings.push(message),
  });

  beforeEach(() => { dir = mkdtempSync(path.join(tmpdir(), "miki-lastgood-")); file = path.join(dir, "agent.json"); parseCalls = 0; });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("parses once and serves later calls from the cache", () => {
    writeFileSync(file, JSON.stringify({ mode: "a" }));
    const read = make([]);
    expect(read()).toEqual({ mode: "a" });
    expect(read()).toEqual({ mode: "a" });
    expect(read()).toEqual({ mode: "a" });
    expect(parseCalls).toBe(1);
  });

  it("hands out copies so one caller cannot corrupt the cache", () => {
    writeFileSync(file, JSON.stringify({ nested: { value: 1 } }));
    const read = make([]);
    (read().nested as { value: number }).value = 99;
    expect(read()).toEqual({ nested: { value: 1 } });
  });

  it("reloads when the file changes", () => {
    writeFileSync(file, JSON.stringify({ mode: "a" }));
    const read = make([]);
    expect(read()).toEqual({ mode: "a" });
    writeFileSync(file, JSON.stringify({ mode: "bb" }));
    bump(5);
    expect(read()).toEqual({ mode: "bb" });
    expect(parseCalls).toBe(2);
  });

  it("keeps the last good configuration when an edit breaks the file, and warns only once", () => {
    writeFileSync(file, JSON.stringify({ system_access: "workspace_only" }));
    const warnings: string[] = [];
    const read = make(warnings);
    expect(read()).toEqual({ system_access: "workspace_only" });
    writeFileSync(file, "{ broken");
    bump(5);
    expect(read()).toEqual({ system_access: "workspace_only" });
    expect(read()).toEqual({ system_access: "workspace_only" });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/Keeping the last configuration/);
    writeFileSync(file, JSON.stringify({ system_access: "full" }));
    bump(10);
    expect(read()).toEqual({ system_access: "full" });
  });

  it("uses the fallback only when the file never loaded", () => {
    const warnings: string[] = [];
    const read = make(warnings);
    expect(read()).toEqual({});
    expect(read()).toEqual({});
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/built-in defaults/);
  });

  it("keeps serving the last good value if the file disappears", () => {
    writeFileSync(file, JSON.stringify({ mode: "a" }));
    const read = make([]);
    read();
    rmSync(file);
    expect(read()).toEqual({ mode: "a" });
  });
});
