/**
 * Conservative deterministic near-duplicate detection for self-proposed goals.
 * This is intentionally local and cheap: proposal deduplication must not require
 * another LLM call or collapse distinct goals that merely share a broad topic.
 */
const STOP_WORDS = new Set([
  "a", "an", "and", "for", "from", "in", "into", "of", "on", "or", "please", "the", "to", "with",
  "my", "our", "your", "this", "that", "these", "those", "all", "some", "about", "make",
]);

const CONCEPT_ALIASES: Record<string, string> = {
  audit: "inspect", check: "inspect", examine: "inspect", inspect: "inspect", review: "inspect", scan: "inspect",
  bug: "defect", bugs: "defect", defect: "defect", defects: "defect", issue: "defect", issues: "defect", error: "defect", errors: "defect",
  vulnerability: "security", vulnerabilities: "security", secure: "security", security: "security",
  fix: "repair", repair: "repair", resolve: "repair", correct: "repair",
  test: "testing", tests: "testing", testing: "testing", verify: "testing", validate: "testing",
  summarize: "summary", summary: "summary",
  optimize: "optimization", optimization: "optimization", improve: "optimization",
};

function normalizeTitle(value: string): string {
  return value.toLocaleLowerCase().normalize("NFKC").replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/\s+/g, " ");
}

function tokens(value: string): Set<string> {
  return new Set(
    normalizeTitle(value)
      .split(" ")
      .filter((token) => token.length > 1 && !STOP_WORDS.has(token))
      .map((token) => CONCEPT_ALIASES[token] ?? token),
  );
}

export function areGoalTitlesNearDuplicates(leftTitle: string, rightTitle: string): boolean {
  const leftNormalized = normalizeTitle(leftTitle);
  const rightNormalized = normalizeTitle(rightTitle);
  if (!leftNormalized || !rightNormalized) return false;
  if (leftNormalized === rightNormalized) return true;

  const left = tokens(leftTitle);
  const right = tokens(rightTitle);
  if (left.size < 3 || right.size < 3) return false;

  let overlap = 0;
  for (const token of left) if (right.has(token)) overlap += 1;
  const union = left.size + right.size - overlap;
  const jaccard = union ? overlap / union : 0;
  const containment = overlap / Math.min(left.size, right.size);
  // High overlap is required; one shared generic project/topic word is not enough.
  return overlap >= 3 && (jaccard >= 0.78 || containment >= 0.9);
}
