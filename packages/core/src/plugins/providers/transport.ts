import OpenAI from "openai";
import { REMOTE_TIMEOUT_MS } from "./provider-timeouts.js";

export interface ProviderTransportConfig {
  id: string;
  displayName: string;
  baseUrl: string;
  apiKeyEnv?: string;
  emptyApiKeyAllowed: boolean;
  local?: boolean;
}

export function providerClient(
  provider: ProviderTransportConfig,
  apiKey: string,
  timeoutMs?: number,
): OpenAI {
  const effectiveKey =
    apiKey || (provider.emptyApiKeyAllowed ? "local-no-auth-required" : apiKey);
  return new OpenAI({
    baseURL: provider.baseUrl,
    apiKey: effectiveKey,
    timeout: timeoutMs ?? REMOTE_TIMEOUT_MS,
    maxRetries: 0,
  });
}
