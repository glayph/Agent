/**
 * Keep tool metadata concise so schema descriptions do not bloat every LLM call,
 * while still giving enough detail for accurate tool selection.
 */
export function resolveToolSchemaDescriptionLimit(contextWindowTokens?: number): number {
  if (contextWindowTokens === undefined || !Number.isFinite(contextWindowTokens)) return 12_000;
  const normalized = Math.max(128, Math.floor(contextWindowTokens));
  return Math.max(420, Math.min(12_000, Math.floor(normalized * 0.08)));
}
