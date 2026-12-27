import { mapNormalizedToDisplay } from "../grammar.js";
import type { ActionLine, DeskTransport } from "../types.js";

export interface DeskRpcCaller {
  call<T = Record<string, unknown>>(method: string, params?: Record<string, unknown>, timeoutMs?: number): Promise<T>;
}

/**
 * Concrete DeskTransport bridging `ContinuousVisualLoop` directly to the
 * native Rust `miki-desk` JSON-RPC 2.0 daemon (zero Python, zero Playwright).
 */
export class MikiDeskTransport implements DeskTransport {
  private cachedDisplay?: { width: number; height: number };

  constructor(private readonly rpc: DeskRpcCaller) {}

  async getDisplaySize(): Promise<{ width: number; height: number }> {
    if (this.cachedDisplay) return this.cachedDisplay;
    const res = await this.rpc.call<{ displays?: Array<{ width: number; height: number; primary?: boolean }> }>(
      "screen.list_displays",
      {},
      5_000,
    );
    const primary = res.displays?.find((d) => d.primary) ?? res.displays?.[0];
    this.cachedDisplay = {
      width: primary?.width && primary.width > 0 ? primary.width : 1920,
      height: primary?.height && primary.height > 0 ? primary.height : 1080,
    };
    return this.cachedDisplay;
  }

  async capture(opts: {
    maxEdge?: number;
    format?: "webp" | "jpeg";
    quality?: number;
    onlyIfChanged?: boolean;
    diffThreshold?: number;
  }): Promise<{
    changed: boolean;
    frameId: number;
    width: number;
    height: number;
    diffScore: number;
    frameHash: string;
    mime?: string;
    dataBase64?: string;
  }> {
    const res = await this.rpc.call<{
      changed: boolean;
      frame_id: number;
      width: number;
      height: number;
      diff_score: number;
      frame_hash: string;
      mime?: string;
      data_b64?: string;
    }>("screen.capture", {
      max_edge: opts.maxEdge ?? 1280,
      format: opts.format ?? "webp",
      quality: opts.quality ?? 75,
      only_if_changed: opts.onlyIfChanged ?? true,
      diff_threshold: opts.diffThreshold ?? 0.015,
    });

    return {
      changed: res.changed,
      frameId: res.frame_id,
      width: res.width,
      height: res.height,
      diffScore: res.diff_score,
      frameHash: res.frame_hash,
      mime: res.mime,
      dataBase64: res.data_b64,
    };
  }

  async executeAction(action: ActionLine, display: { width: number; height: number }): Promise<void> {
    if (action.op === "wait") {
      const ms = Number(action.args[0] ?? 250);
      await new Promise((resolve) => setTimeout(resolve, ms));
      return;
    }

    if (action.op === "click" || action.op === "dclick" || action.op === "rclick") {
      const pt = mapNormalizedToDisplay(Number(action.args[0]), Number(action.args[1]), display);
      await this.rpc.call("input.click", {
        x: pt.x,
        y: pt.y,
        button: action.op === "rclick" ? "right" : "left",
        count: action.op === "dclick" ? 2 : 1,
      });
      return;
    }

    if (action.op === "drag") {
      const p1 = mapNormalizedToDisplay(Number(action.args[0]), Number(action.args[1]), display);
      const p2 = mapNormalizedToDisplay(Number(action.args[2]), Number(action.args[3]), display);
      await this.rpc.call("input.drag", { x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y });
      return;
    }

    if (action.op === "scroll") {
      const pt = mapNormalizedToDisplay(Number(action.args[0]), Number(action.args[1]), display);
      await this.rpc.call("input.scroll", {
        x: pt.x,
        y: pt.y,
        dx: Number(action.args[2] ?? 0),
        dy: Number(action.args[3] ?? 0),
      });
      return;
    }

    if (action.op === "type") {
      await this.rpc.call("input.type_text", { text: String(action.args[0] ?? "") });
      return;
    }

    if (action.op === "key") {
      await this.rpc.call("input.key_combo", { keys: [String(action.args[0] ?? "")] });
      return;
    }

    if (action.op === "hotkey") {
      await this.rpc.call("input.key_combo", { keys: action.args[0] as string[] });
    }
  }
}
