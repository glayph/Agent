/**
 * Keep tool metadata useful without letting schema descriptions overwhelm small
 * context windows. Large local models receive proportionally more detail.
 */
export function resolveToolSchemaDescriptionLimit(contextWindowTokens?: number): number {
  if (contextWindowTokens === undefined || !Number.isFinite(contextWindowTokens)) return 12_000;
  const normalized = Math.max(128, Math.floor(contextWindowTokens));
  return Math.max(420, Math.min(12_000, Math.floor(normalized * 0.08)));
}
