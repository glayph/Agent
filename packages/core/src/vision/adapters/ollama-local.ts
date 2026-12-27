import { buildCompactTurnPrompt, COMPACT_VISUAL_SYSTEM_PROMPT, parseActionLine } from "../grammar.js";
import type { ActionLine, FramePacket, VisionBackend, VisionTurnContext } from "../types.js";

export interface OllamaLocalConfig {
  baseUrl?: string;
  model?: string;
  keepAlive?: string;
}

/**
 * Local offline Vision adapter using Ollama (default: qwen3-vl:8b).
 * Zero cloud API cost, air-gapped capable. Note: typically 3-10x slower
 * than Fast Cloud Vision depending on local GPU VRAM and bandwidth.
 */
export class OllamaLocalVisionBackend implements VisionBackend {
  readonly mode = "local" as const;
  readonly name: string;
  private readonly baseUrl: string;
  private readonly model: string;
  private readonly keepAlive: string;
  private activeAbort?: AbortController;

  constructor(config: OllamaLocalConfig = {}) {
    this.baseUrl = (config.baseUrl ?? "http://127.0.0.1:11434").replace(/\/+$/, "");
    this.model = config.model ?? "qwen3-vl:8b";
    this.keepAlive = config.keepAlive ?? "10m";
    this.name = `local:${this.model}`;
  }

  async start(_ctx: { goal: string; display: { width: number; height: number } }): Promise<void> {
    // Model loads lazily on first frame.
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

    const resp = await fetch(`${this.baseUrl}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: combined,
      body: JSON.stringify({
        model: this.model,
        stream: true,
        keep_alive: this.keepAlive,
        messages: [
          { role: "system", content: COMPACT_VISUAL_SYSTEM_PROMPT },
          { role: "user", content: userText, images: [frame.dataBase64] },
        ],
      }),
    });

    if (!resp.ok || !resp.body) {
      throw new Error(`Ollama local HTTP ${resp.status}: ${await resp.text().catch(() => "no body")}`);
    }

    const decoder = new TextDecoder();
    const reader = resp.body.getReader();
    let ndjsonBuffer = "";
    let lineBuffer = "";

    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        ndjsonBuffer += decoder.decode(value, { stream: true });
        const rows = ndjsonBuffer.split("\n");
        ndjsonBuffer = rows.pop() ?? "";
        for (const row of rows) {
          const trimmed = row.trim();
          if (!trimmed) continue;
          try {
            const parsed = JSON.parse(trimmed) as { message?: { content?: string } };
            const chunk = parsed.message?.content ?? "";
            if (!chunk) continue;
            lineBuffer += chunk;
            const actionLines = lineBuffer.split("\n");
            lineBuffer = actionLines.pop() ?? "";
            for (const al of actionLines) {
              const action = parseActionLine(al);
              if (action) yield action;
            }
          } catch {
            // Ignore malformed NDJSON row.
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
