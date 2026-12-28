import { EventEmitter } from "node:events";
import crypto from "node:crypto";

export type LiveStreamState = "stopped" | "running" | "paused";

export interface LiveFrame {
  /** Monotonic sequence assigned by the bridge */
  seq: number;
  /** Backend frame identifier if provided (e.g. desk-rs frame_id) */
  frameId?: string | number;
  /** Capture/ingest timestamp (ms since epoch) */
  capturedAtMs: number;
  /** Encoded image payload (base64, without data: URI prefix) */
  dataB64: string;
  /** MIME type ("image/webp" | "image/jpeg" | "image/png") */
  mime: string;
  width: number;
  height: number;
  /** Optional multi-monitor capture metadata */
  monitorId?: string | null;
  originX?: number;
  originY?: number;
  scale?: number;
  /** 0..1 diff ratio from backend or local sampled byte-diff */
  diffScore: number;
  /** Hash used for exact-duplicate suppression */
  hash: string;
  /** True when frame came from backend push rather than pull polling */
  pushed: boolean;
}

export interface RawFrameInput {
  frameId?: string | number;
  frame_id?: string | number;
  dataB64?: string;
  data_b64?: string;
  screenshot?: string;
  mime?: string;
  width?: number;
  height?: number;
  monitorId?: string | null;
  monitor_id?: string | null;
  originX?: number;
  origin_x?: number;
  originY?: number;
  origin_y?: number;
  scale?: number;
  diffScore?: number;
  diff_score?: number;
  frameHash?: string;
  frame_hash?: string;
  changed?: boolean;
  unchanged?: boolean;
}

export interface LiveStreamConfig {
  /** Ring buffer capacity (oldest frames overwritten). Default: 8 */
  ringCapacity?: number;
  /** Target frames per second for pull loop & push throttle. Default: 2 */
  targetFps?: number;
  /** Max encoded width sent to pullFn. Default: 1280 */
  maxWidth?: number;
  /** Skip frames with byte-diff score < threshold (0..1). Default: 0.015 */
  diffThreshold?: number;
  /** Force emit at least once every N ms even if unchanged (keepalive). Default: 0 (disabled) */
  maxIdleMs?: number;
  /** Optional pull function used when backend doesn't push frames */
  pullFrame?: (opts: { maxWidth: number; skipIfUnchanged: boolean }) => Promise<RawFrameInput | null>;
}

export interface LiveStreamStats {
  state: LiveStreamState;
  receivedFrames: number;
  emittedFrames: number;
  skippedUnchanged: number;
  skippedThrottled: number;
  droppedOverflows: number;
  bufferedCount: number;
  lastFrameAtMs: number | null;
}

function sampleBytes(data: string, sampleCount = 256): Uint8Array {
  const out = new Uint8Array(sampleCount);
  const len = data.length;
  if (len === 0) return out;
  for (let i = 0; i < sampleCount; i++) {
    const idx = Math.min(len - 1, Math.floor((i * len) / sampleCount));
    out[i] = data.charCodeAt(idx) & 0xff;
  }
  return out;
}

function computeSampledDiff(prev: Uint8Array | null, next: Uint8Array): number {
  if (!prev || prev.length !== next.length) return 1.0;
  let changed = 0;
  for (let i = 0; i < next.length; i++) {
    if (prev[i] !== next[i]) changed++;
  }
  return changed / next.length;
}

/**
 * Low-latency live frame streaming bridge for Skydive-style continuous visual control.
 * Supports both server-pushed frames (`screen.frame` NDJSON notifications from `miki-desk`)
 * and throttled pull polling fallback (e.g. Windows PowerShell `WIN_DESK_SCRIPT`).
 */
export class LiveStreamBridge extends EventEmitter {
  private readonly ringCapacity: number;
  private readonly maxWidth: number;
  private readonly diffThreshold: number;
  private readonly maxIdleMs: number;
  private readonly pullFrame?: LiveStreamConfig["pullFrame"];

  private targetFps: number;
  private buffer: Array<LiveFrame | undefined>;
  private head = 0;
  private size = 0;
  private seq = 0;

  private state: LiveStreamState = "stopped";
  private pullTimer: ReturnType<typeof setTimeout> | null = null;
  private pullInFlight = false;

  private lastEmitAtMs = 0;
  private lastHash = "";
  private lastSample: Uint8Array | null = null;

  private receivedFrames = 0;
  private emittedFrames = 0;
  private skippedUnchanged = 0;
  private skippedThrottled = 0;
  private droppedOverflows = 0;
  private lastFrameAtMs: number | null = null;

  constructor(config: LiveStreamConfig = {}) {
    super();
    this.ringCapacity = Math.max(1, Math.floor(config.ringCapacity ?? 8));
    this.targetFps = Math.max(0.1, Math.min(30, config.targetFps ?? 2));
    this.maxWidth = Math.max(320, Math.floor(config.maxWidth ?? 1280));
    this.diffThreshold = Math.max(0, Math.min(1, config.diffThreshold ?? 0.015));
    this.maxIdleMs = Math.max(0, Math.floor(config.maxIdleMs ?? 0));
    this.pullFrame = config.pullFrame;
    this.buffer = new Array<LiveFrame | undefined>(this.ringCapacity);
  }

  private minIntervalMs(): number {
    return Math.max(16, Math.round(1000 / this.targetFps));
  }

  private setState(next: LiveStreamState): void {
    if (this.state === next) return;
    this.state = next;
    this.emit("state", next);
  }

  private clearTimer(): void {
    if (this.pullTimer) {
      clearTimeout(this.pullTimer);
      this.pullTimer = null;
    }
  }

  private schedulePull(delayMs: number): void {
    this.clearTimer();
    if (this.state !== "running" || !this.pullFrame) return;
    this.pullTimer = setTimeout(() => {
      void this.runPullTick();
    }, Math.max(0, delayMs));
  }

  private async runPullTick(): Promise<void> {
    if (this.state !== "running" || !this.pullFrame || this.pullInFlight) return;
    this.pullInFlight = true;
    const started = Date.now();
    try {
      const raw = await this.pullFrame({
        maxWidth: this.maxWidth,
        skipIfUnchanged: true,
      });
      if (raw && this.state === "running") {
        this.ingestFrame(raw, false);
      }
    } catch (err) {
      this.emit("error", err instanceof Error ? err : new Error(String(err)));
    } finally {
      this.pullInFlight = false;
      const elapsed = Date.now() - started;
      this.schedulePull(Math.max(0, this.minIntervalMs() - elapsed));
    }
  }

  start(): void {
    if (this.state === "running") return;
    this.setState("running");
    if (this.pullFrame) {
      this.schedulePull(0);
    }
  }

  pause(): void {
    if (this.state !== "running") return;
    this.clearTimer();
    this.setState("paused");
  }

  resume(): void {
    if (this.state !== "paused") return;
    this.setState("running");
    if (this.pullFrame) {
      this.schedulePull(0);
    }
  }

  stop(options: { clearBuffer?: boolean } = {}): void {
    this.clearTimer();
    this.setState("stopped");
    if (options.clearBuffer) {
      this.buffer = new Array<LiveFrame | undefined>(this.ringCapacity);
      this.head = 0;
      this.size = 0;
      this.lastHash = "";
      this.lastSample = null;
      this.lastEmitAtMs = 0;
    }
  }

  setTargetFps(fps: number): void {
    this.targetFps = Math.max(0.1, Math.min(30, fps));
    if (this.state === "running" && this.pullFrame && !this.pullInFlight) {
      this.schedulePull(0);
    }
  }

  ingestFrame(raw: RawFrameInput, pushed = false): boolean {
    if (this.state === "paused" || this.state === "stopped") return false;
    this.receivedFrames += 1;

    if (raw.unchanged === true || raw.changed === false) {
      this.skippedUnchanged += 1;
      return false;
    }

    const dataB64 = raw.dataB64 ?? raw.data_b64 ?? raw.screenshot ?? "";
    if (!dataB64) {
      this.skippedUnchanged += 1;
      return false;
    }

    const now = Date.now();
    const keepaliveDue = this.maxIdleMs > 0 && now - this.lastEmitAtMs >= this.maxIdleMs;

    if (pushed && !keepaliveDue && now - this.lastEmitAtMs < this.minIntervalMs()) {
      this.skippedThrottled += 1;
      return false;
    }

    const hash = raw.frameHash ?? raw.frame_hash ?? crypto.createHash("sha1").update(dataB64).digest("hex");
    if (!keepaliveDue && hash === this.lastHash) {
      this.skippedUnchanged += 1;
      return false;
    }

    const sample = sampleBytes(dataB64);
    const providedDiff = raw.diffScore ?? raw.diff_score;
    const diffScore = typeof providedDiff === "number" ? providedDiff : computeSampledDiff(this.lastSample, sample);

    if (!keepaliveDue && diffScore < this.diffThreshold) {
      this.skippedUnchanged += 1;
      return false;
    }

    const frame: LiveFrame = {
      seq: ++this.seq,
      frameId: raw.frameId ?? raw.frame_id,
      capturedAtMs: now,
      dataB64,
      mime: raw.mime ?? "image/png",
      width: typeof raw.width === "number" ? raw.width : 0,
      height: typeof raw.height === "number" ? raw.height : 0,
      monitorId: raw.monitorId ?? raw.monitor_id ?? null,
      originX: raw.originX ?? raw.origin_x,
      originY: raw.originY ?? raw.origin_y,
      scale: raw.scale,
      diffScore,
      hash,
      pushed,
    };

    if (this.size === this.ringCapacity) {
      this.droppedOverflows += 1;
    } else {
      this.size += 1;
    }
    this.buffer[this.head] = frame;
    this.head = (this.head + 1) % this.ringCapacity;

    this.lastEmitAtMs = now;
    this.lastFrameAtMs = now;
    this.lastHash = hash;
    this.lastSample = sample;
    this.emittedFrames += 1;

    this.emit("frame", frame);
    return true;
  }

  getLatestFrame(): LiveFrame | undefined {
    if (this.size === 0) return undefined;
    const idx = (this.head - 1 + this.ringCapacity) % this.ringCapacity;
    return this.buffer[idx];
  }

  getRecentFrames(limit?: number): LiveFrame[] {
    if (this.size === 0) return [];
    const count = limit ? Math.min(this.size, Math.max(0, Math.floor(limit))) : this.size;
    const frames: LiveFrame[] = [];
    const startIdx = (this.head - count + this.ringCapacity) % this.ringCapacity;
    for (let i = 0; i < count; i++) {
      const item = this.buffer[(startIdx + i) % this.ringCapacity];
      if (item) frames.push(item);
    }
    return frames;
  }

  getStats(): LiveStreamStats {
    return {
      state: this.state,
      receivedFrames: this.receivedFrames,
      emittedFrames: this.emittedFrames,
      skippedUnchanged: this.skippedUnchanged,
      skippedThrottled: this.skippedThrottled,
      droppedOverflows: this.droppedOverflows,
      bufferedCount: this.size,
      lastFrameAtMs: this.lastFrameAtMs,
    };
  }

  onFrame(listener: (frame: LiveFrame) => void): () => void {
    this.on("frame", listener);
    return () => this.off("frame", listener);
  }
}
