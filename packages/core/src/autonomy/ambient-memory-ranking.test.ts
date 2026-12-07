import { rankAmbientMemory, type AmbientMemoryCandidate } from "./ambient-memory-ranking.js";

const row = (id: string, summary: string, importance: number, updated_at = "2026-12-01T00:00:00.000Z"): AmbientMemoryCandidate => ({
  id, region: "long_term", summary, content: `${summary} detailed notes`, importance, updated_at,
});

describe("rankAmbientMemory", () => {
  it("prefers memories relevant to the current task over unrelated high-importance notes", () => {
    const ranked = rankAmbientMemory([
      row("unrelated", "Browser theme preferences", 1),
      row("relevant", "TypeScript compiler build errors", 0.5),
      row("other", "Travel planning preferences", 0.9),
    ], "Fix TypeScript compiler build errors", 8, Date.parse("2026-12-06T00:00:00.000Z"));
    expect(ranked[0].id).toBe("relevant");
  });

  it("uses importance and recency when no lexical relevance exists", () => {
    const ranked = rankAmbientMemory([
      row("low", "Old note", 0.2, "2026-01-01T00:00:00.000Z"),
      row("high", "Unrelated but important note", 0.9, "2026-12-05T00:00:00.000Z"),
    ], "What should I do next?", 8, Date.parse("2026-12-06T00:00:00.000Z"));
    expect(ranked[0].id).toBe("high");
  });

  it("respects a bounded result limit", () => {
    const ranked = rankAmbientMemory(Array.from({ length: 25 }, (_, i) => row(String(i), `Note ${i}`, i / 25)), "", 8);
    expect(ranked).toHaveLength(8);
  });
});
