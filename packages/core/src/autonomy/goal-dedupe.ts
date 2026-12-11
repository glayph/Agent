/**
 * Conservative deterministic near-duplicate detection for self-proposed goals.
 * This is intentionally local and cheap: proposal deduplication must not require
 * another LLM call or collapse distinct goals that merely share a broad topic.
 */
const STOP_WORDS = new Set([
  // English stop words
  "a", "an", "and", "for", "from", "in", "into", "of", "on", "or", "please", "the", "to", "with",
  "my", "our", "your", "this", "that", "these", "those", "all", "some", "about", "make",
  // Bengali stop words / common auxiliary verbs & postpositions
  "এবং", "ও", "করে", "করো", "করুন", "করা", "জন্য", "থেকে", "মধ্যে", "এই", "সেই",
  "একটি", "গুলো", "গুলি", "কে", "তে", "এর", "হয়", "হবে", "না", "কি", "দিয়ে", "নিয়ে",
]);

const CONCEPT_ALIASES: Record<string, string> = {
  // English aliases
  audit: "inspect", check: "inspect", examine: "inspect", inspect: "inspect", review: "inspect", scan: "inspect",
  bug: "defect", bugs: "defect", defect: "defect", defects: "defect", issue: "defect", issues: "defect", error: "defect", errors: "defect",
  vulnerability: "security", vulnerabilities: "security", secure: "security", security: "security",
  fix: "repair", repair: "repair", resolve: "repair", correct: "repair",
  test: "testing", tests: "testing", testing: "testing", verify: "testing", validate: "testing",
  summarize: "summary", summary: "summary",
  optimize: "optimization", optimization: "optimization", improve: "optimization",
  // Bengali aliases (including common inflections)
  অডিট: "inspect", পরীক্ষা: "testing", যাচাই: "testing", টেস্ট: "testing",
  নিরাপত্তা: "security", নিরাপত্তার: "security", সিকিউরিটি: "security",
  ত্রুটি: "defect", বাগ: "defect", সমস্যা: "defect", সমস্যার: "defect", ইস্যু: "defect",
  সমাধান: "repair", ঠিক: "repair", ফিক্স: "repair",
  সারাংশ: "summary", সংক্ষেপ: "summary",
  অপ্টিমাইজ: "optimization", উন্নত: "optimization",
  প্রজেক্ট: "project", প্রজেক্টের: "project", প্রকল্প: "project", প্রকল্পের: "project",
  অ্যাপ: "app", অ্যাপের: "app", কোড: "code", কোডের: "code", ফাইল: "file", সিস্টেম: "system",
};

function normalizeTitle(value: string): string {
  return value.toLocaleLowerCase().normalize("NFKC").replace(/[^\p{L}\p{N}\p{M}]+/gu, " ").trim().replace(/\s+/g, " ");
}

function hasNonAscii(value: string): boolean {
  return /[^\x00-\x7F]/u.test(value);
}

function tokens(value: string): Set<string> {
  return new Set(
    normalizeTitle(value)
      .split(" ")
      .filter((token) => token.length > 1 && !STOP_WORDS.has(token))
      .map((token) => CONCEPT_ALIASES[token] ?? token),
  );
}

function charNgrams(value: string, n = 3): Set<string> {
  const compact = value.replace(/\s+/g, "");
  const grams = new Set<string>();
  if (compact.length < n) return grams;
  for (let i = 0; i <= compact.length - n; i += 1) {
    grams.add(compact.slice(i, i + n));
  }
  return grams;
}

export function areGoalTitlesNearDuplicates(leftTitle: string, rightTitle: string): boolean {
  const leftNormalized = normalizeTitle(leftTitle);
  const rightNormalized = normalizeTitle(rightTitle);
  if (!leftNormalized || !rightNormalized) return false;
  if (leftNormalized === rightNormalized) return true;

  const nonAscii = hasNonAscii(leftNormalized) || hasNonAscii(rightNormalized);
  const left = tokens(leftTitle);
  const right = tokens(rightTitle);
  const minTokenCount = nonAscii ? 2 : 3;

  if (left.size >= minTokenCount && right.size >= minTokenCount) {
    let overlap = 0;
    for (const token of left) if (right.has(token)) overlap += 1;
    const union = left.size + right.size - overlap;
    const jaccard = union ? overlap / union : 0;
    const containment = overlap / Math.min(left.size, right.size);
    const jaccardThreshold = nonAscii ? 0.7 : 0.78;
    const containmentThreshold = nonAscii ? 0.85 : 0.9;
    // High overlap is required; one shared generic project/topic word is not enough.
    if (overlap >= minTokenCount && (jaccard >= jaccardThreshold || containment >= containmentThreshold)) {
      return true;
    }
  }

  if (nonAscii && leftNormalized.replace(/\s+/g, "").length >= 8 && rightNormalized.replace(/\s+/g, "").length >= 8) {
    const leftGrams = charNgrams(leftNormalized, 3);
    const rightGrams = charNgrams(rightNormalized, 3);
    if (leftGrams.size > 0 && rightGrams.size > 0) {
      let gramOverlap = 0;
      for (const gram of leftGrams) if (rightGrams.has(gram)) gramOverlap += 1;
      const gramUnion = leftGrams.size + rightGrams.size - gramOverlap;
      if (gramUnion > 0 && gramOverlap / gramUnion >= 0.68) {
        return true;
      }
    }
  }

  return false;
}
