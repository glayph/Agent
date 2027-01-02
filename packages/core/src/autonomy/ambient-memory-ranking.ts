export interface AmbientMemoryCandidate {
  id: string;
  region: string;
  summary: string;
  content: string;
  importance: number;
  updated_at: string;
}

/** Words and character trigrams in any script. No stopword list: IDF discounts what is common. */
function tokenize(text: string): Set<string> {
  const out = new Set<string>();
  for (const word of text.normalize("NFKC").toLocaleLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? []) {
    out.add(word);
    const chars = Array.from(`^${word}$`);
    for (let i = 0; i + 3 <= chars.length; i++) out.add(`#${chars.slice(i, i + 3).join("")}`);
  }
  return out;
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

  const indexed = candidates.map((candidate) => ({
    summary: tokenize(candidate.summary),
    content: tokenize(candidate.content.slice(0, 4_000)),
    region: tokenize(candidate.region),
  }));
  const weights = [...queryTokens].map((token) => {
    const df = indexed.filter((doc) => doc.summary.has(token) || doc.content.has(token)).length;
    return { token, idf: Math.log(1 + (indexed.length - df + 0.5) / (df + 0.5)) };
  });
  const totalWeight = weights.reduce((sum, item) => sum + item.idf, 0) || 1;

  const ranked = candidates.map((candidate, index) => {
    const doc = indexed[index]!;
    let summaryHits = 0;
    let contentHits = 0;
    let regionHits = 0;
    for (const { token, idf } of weights) {
      if (doc.summary.has(token)) summaryHits += idf;
      if (doc.content.has(token)) contentHits += idf;
      if (doc.region.has(token)) regionHits += idf;
    }
    const normalizedImportance = Math.max(0, Math.min(1, Number(candidate.importance) || 0));
    const relevance = (summaryHits * 2.5 + contentHits + regionHits * 0.25) / totalWeight;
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
