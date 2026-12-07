import { safeProviderFetch } from "../../safe-fetch.js";
import type { ProviderTransportConfig } from "../../transport.js";

export interface GeminiDiscoveredModel {
  id: string;
  owned_by?: string;
}

function geminiModelsUrl(provider: ProviderTransportConfig): string {
  return `${provider.baseUrl
    .replace(/\/v1beta\/openai\/?$/i, "/v1beta")
    .replace(/\/+$/, "")}/models`;
}

export async function fetchGeminiModels(
  provider: ProviderTransportConfig,
  apiKey: string,
  timeoutMs = 10_000,
): Promise<GeminiDiscoveredModel[]> {
  const headers: Record<string, string> = {};
  const isGoogleNative = /generativelanguage\.googleapis\.com/i.test(provider.baseUrl);
  if (apiKey) {
    headers["x-goog-api-key"] = apiKey;
    if (!isGoogleNative) headers.authorization = `Bearer ${apiKey}`;
  }
  let pageToken = "";
  const allModels: unknown[] = [];
  do {
    const modelsBase = geminiModelsUrl(provider);
    const url = isGoogleNative
      ? `${modelsBase}?pageSize=1000${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""}`
      : modelsBase;
    const response = await safeProviderFetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) }, { timeoutMs });
    const text = await response.text();
    let body: unknown = {};
    try { body = text.trim() ? (JSON.parse(text) as unknown) : {}; } catch { body = text; }
    if (!response.ok) {
      const detail = typeof body === "string" ? body : body && typeof body === "object" && "error" in body ? JSON.stringify((body as { error?: unknown }).error) : `HTTP ${response.status}`;
      throw new Error(`Gemini model discovery failed: ${detail}`);
    }
    if (body && typeof body === "object") {
      const modelsList = Array.isArray((body as { models?: unknown }).models)
        ? (body as { models: unknown[] }).models
        : Array.isArray((body as { data?: unknown }).data)
          ? (body as { data: unknown[] }).data
          : null;
      if (modelsList) allModels.push(...modelsList);
    }
    pageToken = body && typeof body === "object" && typeof (body as { nextPageToken?: unknown }).nextPageToken === "string"
      ? (body as { nextPageToken: string }).nextPageToken : "";
  } while (pageToken);
  return allModels.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const record = item as {
      name?: unknown;
      baseModelId?: unknown;
      owned_by?: unknown;
      supportedGenerationMethods?: unknown;
    };
    const supported = Array.isArray(record.supportedGenerationMethods)
      ? record.supportedGenerationMethods
      : [];
    if (
      supported.length > 0 &&
      !supported.some((method) => method === "generateContent")
    ) {
      return [];
    }
    const rawId =
      typeof record.baseModelId === "string"
        ? record.baseModelId
        : typeof record.name === "string"
          ? record.name.replace(/^models\//i, "")
          : typeof (record as { id?: unknown }).id === "string"
            ? String((record as { id?: unknown }).id).replace(/^models\//i, "")
            : "";
    const id = rawId.trim();
    if (!id) return [];
    return [
      {
        id,
        ...(typeof record.owned_by === "string"
          ? { owned_by: record.owned_by }
          : {}),
      },
    ];
  });
}

export async function testGeminiConnection(
  provider: ProviderTransportConfig,
  apiKey: string,
  timeoutMs = 10_000,
): Promise<{ ok: boolean; latencyMs: number; error?: string }> {
  const started = Date.now();
  try {
    await fetchGeminiModels(provider, apiKey, timeoutMs);
    return { ok: true, latencyMs: Date.now() - started };
  } catch (error) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}
