/** Require an explicit request-scoped API key before forwarding stored/environment credentials to a new origin. */
export function providerOriginDiffers(candidateBase: unknown, trustedBase: unknown): boolean {
  if (typeof candidateBase !== "string" || !candidateBase.trim()) return false;
  if (typeof trustedBase !== "string" || !trustedBase.trim()) return true;
  try {
    const candidate = new URL(candidateBase);
    const trusted = new URL(trustedBase);
    if (!/^https?:$/.test(candidate.protocol) || !/^https?:$/.test(trusted.protocol)) return true;
    return candidate.origin !== trusted.origin;
  } catch {
    return true;
  }
}
