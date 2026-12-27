import { buildCompactTurnPrompt, COMPACT_VISUAL_SYSTEM_PROMPT, parseActionLine } from "../grammar.js";
import type { ActionLine, FramePacket, VisionBackend, VisionTurnContext } from "../types.js";

export interface FastCloudConfig {
  endpointUrl: string;
  apiKey: string;
  model: string;
  temperature?: number;
}

/**
 * Fast Cloud Vision adapter (default, lowest cost).
 * Supports OpenAI-compatible SSE chat completions endpoints (Gemini OpenAI-compat,
 * OpenAI, DeepSeek-compatible vision models) using compact line-by-line grammar.
 */
export class FastCloudVisionBackend implements VisionBackend {
  readonly mode = "fast-cloud" as const;
  readonly name: string;
  private activeAbort?: AbortController;

  constructor(private readonly config: FastCloudConfig) {
    this.name = `fast-cloud:${config.model}`;
  }

  async start(_ctx: { goal: string; display: { width: number; height: number } }): Promise<void> {
    // Stateless HTTPS SSE; no persistent billing while idle.
  }

  async *streamTurn(
    frame: FramePacket,
    ctx: VisionTurnContext,
    signal: AbortSignal,
  ): AsyncIterable<ActionLine> {
    this.activeAbort = new AbortController();
    const combined = AbortSignal.any([signal, this.activeAbort.signal]);
    const userText = buildCompactTurnPrompt({
      goal: ctx.goal,
      memo: ctx.memo,
      recentActions: ctx.recentActions,
      activeWindowTitle: frame.activeWindowTitle,
      observationHint: ctx.observationHint,
    });

    const resp = await fetch(this.config.endpointUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.config.apiKey}`,
      },
      signal: combined,
      body: JSON.stringify({
        model: this.config.model,
        stream: true,
        temperature: this.config.temperature ?? 0.1,
        messages: [
          { role: "system", content: COMPACT_VISUAL_SYSTEM_PROMPT },
          {
            role: "user",
            content: [
              { type: "text", text: userText },
              {
                type: "image_url",
                image_url: { url: `data:${frame.mime};base64,${frame.dataBase64}` },
              },
            ],
          },
        ],
      }),
    });

    if (!resp.ok || !resp.body) {
      throw new Error(`Fast Cloud Vision HTTP ${resp.status}: ${await resp.text().catch(() => "no body")}`);
    }

    const decoder = new TextDecoder();
    const reader = resp.body.getReader();
    let sseBuffer = "";
    let lineBuffer = "";

    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        sseBuffer += decoder.decode(value, { stream: true });
        const events = sseBuffer.split("\n");
        sseBuffer = events.pop() ?? "";

        for (const ev of events) {
          const trimmed = ev.trim();
          if (!trimmed.startsWith("data:")) continue;
          const payload = trimmed.slice(5).trim();
          if (!payload || payload === "[DONE]") continue;
          try {
            const parsed = JSON.parse(payload) as {
              choices?: Array<{ delta?: { content?: string } }>;
            };
            const chunk = parsed.choices?.[0]?.delta?.content ?? "";
            if (!chunk) continue;
            lineBuffer += chunk;
            const actionLines = lineBuffer.split("\n");
            lineBuffer = actionLines.pop() ?? "";
            for (const al of actionLines) {
              const action = parseActionLine(al);
              if (action) yield action;
            }
          } catch {
            // Ignore malformed SSE keep-alive chunks.
          }
        }
      }

      if (lineBuffer.trim()) {
        const action = parseActionLine(lineBuffer);
        if (action) yield action;
      }
    } finally {
      reader.releaseLock();
    }
  }

  async interrupt(): Promise<void> {
    this.activeAbort?.abort();
  }

  async close(): Promise<void> {
    this.activeAbort?.abort();
  }
}
