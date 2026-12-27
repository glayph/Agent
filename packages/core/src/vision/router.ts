import type { BackendMode, VisionBackend } from "./types.js";

export interface ModelRouterPolicy {
  defaultMode: BackendMode;
  localOnly?: boolean;
  realtimeAutoMuteSeconds: number;
  realtimeHardCloseSeconds: number;
  localLatencyWarningShown?: boolean;
}

export const DEFAULT_ROUTER_POLICY: ModelRouterPolicy = {
  defaultMode: "fast-cloud",
  localOnly: false,
  realtimeAutoMuteSeconds: 15,
  realtimeHardCloseSeconds: 30,
};

/**
 * Hybrid Vision Router switching cleanly between:
 * - Fast Cloud Vision (default, lowest cost, changed-frame SSE streaming)
 * - Realtime Streaming (Gemini Live / OpenAI Realtime WS + auto-mute cost guard)
 * - Local Mode (Ollama qwen3-vl / llama-vision, air-gapped with latency warning)
 */
export class HybridVisionRouter {
  private readonly backends = new Map<BackendMode, VisionBackend>();
  private activeMode: BackendMode;

  constructor(private readonly policy: ModelRouterPolicy = DEFAULT_ROUTER_POLICY) {
    this.activeMode = policy.localOnly ? "local" : policy.defaultMode;
  }

  register(backend: VisionBackend): void {
    this.backends.set(backend.mode, backend);
  }

  selectMode(opts: { voiceActive?: boolean; sensitiveLocalOnly?: boolean; requested?: BackendMode } = {}): {
    mode: BackendMode;
    warning?: string;
  } {
    if (this.policy.localOnly || opts.sensitiveLocalOnly) {
      this.activeMode = "local";
      return {
        mode: "local",
        warning: "Local vision mode active (Ollama): expect 3-10x slower turn latency than Fast Cloud Vision.",
      };
    }

    if (opts.requested && this.backends.has(opts.requested)) {
      this.activeMode = opts.requested;
      return {
        mode: opts.requested,
        warning:
          opts.requested === "local"
            ? "Local vision mode active: slower GPU prefill/decode compared to Fast Cloud Vision."
            : opts.requested === "realtime"
              ? `Realtime streaming guarded by ${this.policy.realtimeAutoMuteSeconds}s auto-mute and ${this.policy.realtimeHardCloseSeconds}s WS close.`
              : undefined,
      };
    }

    if (opts.voiceActive && this.backends.has("realtime")) {
      this.activeMode = "realtime";
      return { mode: "realtime" };
    }

    this.activeMode = this.backends.has(this.policy.defaultMode)
      ? this.policy.defaultMode
      : ([...this.backends.keys()][0] ?? "fast-cloud");
    return { mode: this.activeMode };
  }

  getActiveBackend(): VisionBackend {
    const backend = this.backends.get(this.activeMode);
    if (!backend) {
      throw new Error(`No vision backend registered for mode '${this.activeMode}'.`);
    }
    return backend;
  }
}
