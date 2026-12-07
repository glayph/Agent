export interface AmbientMemoryCandidate {
  id: string;
  region: string;
  summary: string;
  content: string;
  importance: number;
  updated_at: string;
}

const STOP_WORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "by", "for", "from", "in", "into", "is", "it", "of", "on", "or", "the", "to", "was", "with",
  "আমার", "এবং", "এই", "একটি", "করে", "করা", "জন্য", "থেকে", "এটা", "যে", "কি", "কী", "হয়", "হবে",
]);

function tokenize(text: string): Set<string> {
  return new Set(
    text.toLocaleLowerCase().normalize("NFKC")
      .match(/[\p{L}\p{N}]{2,}/gu)?.filter((token) => !STOP_WORDS.has(token)) ?? [],
  );
}

function recencyScore(updatedAt: string, nowMs: number): number {
  const parsed = Date.parse(updatedAt);
  if (!Number.isFinite(parsed)) return 0;
  const ageDays = Math.max(0, (nowMs - parsed) / 86_400_000);
  return 0.12 / (1 + ageDays / 30);
}

/** Ranks a bounded candidate set by current-task relevance, with importance/recency as tie-breakers. */
export function rankAmbientMemory<T extends AmbientMemoryCandidate>(
  candidates: T[],
  currentContext: string,
  limit = 8,
  nowMs = Date.now(),
): T[] {
  const safeLimit = Math.max(0, Math.min(20, Math.floor(limit)));
  if (safeLimit === 0 || candidates.length === 0) return [];
  const queryTokens = tokenize(currentContext);

  const ranked = candidates.map((candidate, index) => {
    const summaryTokens = tokenize(candidate.summary);
    const contentTokens = tokenize(candidate.content.slice(0, 4_000));
    const regionTokens = tokenize(candidate.region);
    let summaryHits = 0;
    let contentHits = 0;
    let regionHits = 0;
    for (const token of queryTokens) {
      if (summaryTokens.has(token)) summaryHits += 1;
      if (contentTokens.has(token)) contentHits += 1;
      if (regionTokens.has(token)) regionHits += 1;
    }
    const normalizedImportance = Math.max(0, Math.min(1, Number(candidate.importance) || 0));
    const relevance = queryTokens.size === 0 ? 0 :
      (summaryHits * 2.5 + contentHits + regionHits * 0.25) / queryTokens.size;
    const score = relevance + normalizedImportance * 0.18 + recencyScore(candidate.updated_at, nowMs);
    return { candidate, index, score, relevance };
  });

  // If there is no lexical match (e.g. an abstract question), preserve the old useful
  // importance/recency fallback instead of passing an empty memory context.
  const hasRelevantMatch = ranked.some((item) => item.relevance > 0);
  ranked.sort((a, b) => b.score - a.score || a.index - b.index);
  if (!hasRelevantMatch) {
    ranked.sort((a, b) =>
      (Number(b.candidate.importance) || 0) - (Number(a.candidate.importance) || 0) ||
      b.candidate.updated_at.localeCompare(a.candidate.updated_at) || a.index - b.index,
    );
  }
  return ranked.slice(0, safeLimit).map((item) => item.candidate);
}
