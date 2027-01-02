/**
 * Language-neutral lexical ranking: BM25 over words plus character trigrams.
 * No stopword or suffix lists: IDF discounts common words, and trigrams let inflected
 * or differently spelled forms of a word still meet, in any script.
 */
const WORD_RE = /[\p{L}\p{M}\p{N}]+/gu;
const GRAM_WEIGHT = 0.5;
/** Share of the query's information (IDF mass) a document must cover to count as a match. */
export const MIN_COVERAGE = 0.2;

export function normalizeText(text: string): string {
  // NFKC also gives য়/ড়/ঢ় one canonical form; join controls are typing artifacts.
  return text.normalize("NFKC").replace(/[\u200c\u200d\ufeff]/g, "").toLowerCase();
}

export function words(text: string): string[] {
  return normalizeText(text).match(WORD_RE) ?? [];
}

/** Word features ("w:") and boundary-marked character trigrams ("g:"). */
export function features(text: string): Map<string, number> {
  const counts = new Map<string, number>();
  const add = (key: string) => counts.set(key, (counts.get(key) ?? 0) + 1);
  for (const word of words(text)) {
    add(`w:${word}`);
    const chars = Array.from(`^${word}$`);
    for (let i = 0; i + 3 <= chars.length; i++) add(`g:${chars.slice(i, i + 3).join("")}`);
  }
  return counts;
}

export interface FeatureDoc {
  counts: Map<string, number>;
  /** Number of words, for length normalisation. */
  length: number;
}

export function featureDoc(text: string): FeatureDoc {
  return { counts: features(text), length: words(text).length };
}

const cache = new Map<string, FeatureDoc>();
/** Documents are re-ranked on every query; featurising them once keeps that cheap. */
export function cachedFeatureDoc(text: string): FeatureDoc {
  let doc = cache.get(text);
  if (!doc) {
    doc = featureDoc(text);
    if (cache.size >= 4000) cache.delete(cache.keys().next().value!);
    cache.set(text, doc);
  }
  return doc;
}

/** One score per document, 0 for documents that cover too little of the query. */
export function rankFeatures(query: string, docs: readonly FeatureDoc[], minCoverage = MIN_COVERAGE): number[] {
  const terms = [...features(query).keys()];
  if (!terms.length || !docs.length) return docs.map(() => 0);
  const avgLength = docs.reduce((sum, doc) => sum + doc.length, 0) / docs.length || 1;
  const weighted = terms.map((term) => {
    const df = docs.reduce((sum, doc) => sum + (doc.counts.has(term) ? 1 : 0), 0);
    const idf = Math.log(1 + (docs.length - df + 0.5) / (df + 0.5));
    return { term, idf, weight: term.startsWith("g:") ? GRAM_WEIGHT : 1 };
  });
  const total = weighted.reduce((sum, item) => sum + item.idf * item.weight, 0);
  const k1 = 1.2;
  const b = 0.75;
  return docs.map((doc) => {
    let score = 0;
    let covered = 0;
    for (const { term, idf, weight } of weighted) {
      const tf = doc.counts.get(term) ?? 0;
      if (!tf) continue;
      covered += idf * weight;
      score += weight * idf * ((tf * (k1 + 1)) / (tf + k1 * (1 - b + (b * doc.length) / avgLength)));
    }
    // Covering more of the query outranks repeating a little of it in a shorter text.
    return covered / total >= minCoverage ? score * (covered / total) : 0;
  });
}
