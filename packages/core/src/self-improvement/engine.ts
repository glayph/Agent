import { createHash } from "node:crypto";

export type LLMCallFn = (
  messages: Array<{ role: string; content: string }>,
) => Promise<{ choices: Array<{ message: { content: string | null } }> }>;

type Scope = {
  agentId?: string;
  ownerId?: string;
  workspaceId?: string;
  scopeKey?: string;
};

type LearningExperience = {
  id: string;
  actionKey: string;
  actionPayload: Record<string, unknown>;
  contextHash: string;
  contextSummary: string;
  outcome: string;
  reward: number;
  rewardComponents: Record<string, number>;
  policyVersion: number;
  modelId: string | null;
  createdAt: string;
  [key: string]: unknown;
};

type LearningStore = {
  normalizeScope(scope?: Scope): Scope & { scopeKey: string };
  recordExperience(input: Record<string, unknown>): {
    stored: boolean;
    duplicate: boolean;
    row: LearningExperience;
  };
  recordExperienceAndUpdatePolicy?(input: Record<string, unknown>): {
    stored: boolean;
    duplicate: boolean;
    row: LearningExperience;
  };
  listExperiences(
    scope?: Scope,
    options?: Record<string, unknown>,
  ): LearningExperience[];
  getExperienceStats(
    scope?: Scope,
    options?: Record<string, unknown>,
  ): Record<string, unknown>;
  readPolicyState(scope?: Scope): Record<string, unknown>;
  upsertPolicyState(
    scope?: Scope,
    state?: Record<string, unknown>,
  ): Record<string, unknown>;
  startCycle(
    scope: Scope | undefined,
    cycleType: string,
    metadata?: Record<string, unknown>,
  ): Record<string, unknown>;
  finishCycle(
    cycleId: string,
    result?: Record<string, unknown>,
  ): Record<string, unknown>;
  countCyclesSince(
    scope: Scope | undefined,
    cycleType: string,
    since?: string,
  ): number;
  lastCycle(
    scope: Scope | undefined,
    cycleType: string,
  ): Record<string, unknown> | null;
  createProposal(
    input?: Record<string, unknown>,
  ): Record<string, unknown> | null;
  listProposals(
    scope: Scope | undefined,
    options?: Record<string, unknown>,
  ): Array<Record<string, unknown> | null>;
  approveProposal?(scope: Scope | undefined, proposalId: string, approvalId?: string): Record<string, unknown> | null;
  applyProposal?(scope: Scope | undefined, proposalId: string): Record<string, unknown> | null;
  recordDecision?(input: Record<string, unknown>): Record<string, unknown>;
  createPolicySnapshot?(scope: Scope | undefined, input?: Record<string, unknown>): Record<string, unknown> | null;
  getActivePolicySnapshot?(scope: Scope | undefined): Record<string, unknown> | null;
  promotePolicySnapshot?(scope: Scope | undefined, id: string, approvalId?: string): Record<string, unknown> | null;
  pruneExperiences?(scope: Scope | undefined, retentionDays?: number): number;
  pruneLearningData?(scope: Scope | undefined, retentionDays?: number): Record<string, number>;
};

type MemoryIntegration = {
  tkg?: { learningStore?: LearningStore | null };
};

export interface SelfImprovementConfig {
  enabled?: boolean;
  reflection_interval_minutes?: number;
  optimization_interval_minutes?: number;
  prompt_tuning_interval_minutes?: number;
  max_daily_reflections?: number;
  max_reflections_per_day?: number;
  auto_apply_optimizations?: boolean;
  drift_threshold?: number;
  guardrails?: {
    enabled?: boolean;
    max_prompt_drift_percent?: number;
  };
  behavior_learning?: {
    enabled?: boolean;
    mode?: "observe" | "draft" | "apply";
    exploration_rate?: number;
    min_samples?: number;
    max_draft_notes?: number;
    exploration_floor?: number;
    exploration_decay?: number;
    retention_days?: number;
    edge_credit_eta?: number;
  };
  circuit_breaker_window_ms?: number;
}

interface CircuitBreaker {
  tripped: boolean;
  errorRate: number;
  totalCalls: number;
  recentErrors: string[];
  state: "closed" | "open" | "half_open";
  openedAt?: number;
}

type CycleType = "reflection" | "optimization" | "prompt_tuning";

// Findings the engine writes when the analysis model did not answer. They carry no lesson, so they are never fed back.
const PLACEHOLDER_FINDINGS = new Set([
  "Deterministic reward and outcome summary generated.",
  "Prompt tuning requires a draft review before any application.",
]);

// The analysis model returns JSON ({finding, confidence, recommendation}); plain text is kept as it is.
function findingText(raw: unknown): string {
  const text = String(raw ?? "").replace(/\s+/g, " ").trim();
  if (!text) return "";
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed && typeof parsed === "object") {
      const record = parsed as Record<string, unknown>;
      const finding = String(record.finding ?? "").trim();
      const recommendation = String(record.recommendation ?? "").trim();
      return [finding, recommendation && `Suggested: ${recommendation}`].filter(Boolean).join(" ").slice(0, 300);
    }
  } catch {
    /* plain-text finding */
  }
  return text.slice(0, 300);
}

// Why the run was accepted or rejected, taken from the stored acceptance result when there is one.
function acceptanceReason(payload: unknown): string {
  if (!payload || typeof payload !== "object") return "";
  const acceptance = (payload as Record<string, unknown>).acceptance;
  if (!acceptance || typeof acceptance !== "object") return "";
  const record = acceptance as Record<string, unknown>;
  return String(record.reason ?? record.summary ?? "").replace(/\s+/g, " ").slice(0, 240);
}

function clamp(value: number, min: number, max: number): number {
  return Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : min;
}

function unit(value: unknown, fallback = 0): number {
  const number = Number(value);
  return Number.isFinite(number) ? clamp(number, 0, 1) : fallback;
}

function signed(value: unknown, fallback = 0): number {
  const number = Number(value);
  return Number.isFinite(number) ? clamp(number, -1, 1) : fallback;
}

function positiveInt(value: unknown, fallback: number): number {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : fallback;
}

function safeError(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).slice(0, 500);
}

function isoDaysAgo(days: number): string {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
}

function contextHash(value: unknown): string {
  return createHash("sha256")
    .update(
      String(value ?? "")
        .trim()
        .toLowerCase(),
    )
    .digest("hex");
}

function modeOf(config: SelfImprovementConfig): "observe" | "draft" | "apply" {
  const mode = config.behavior_learning?.mode;
  return mode === "apply" || mode === "draft" ? mode : "observe";
}

function stableContextBucket(input: { context?: string; taskClass?: string; tools?: string[]; modelId?: string }): string {
  const normalized = JSON.stringify({ taskClass: input.taskClass || "unknown", tools: [...(input.tools || [])].map(String).sort(), model: input.modelId || "unknown", context: String(input.context || "").trim().toLowerCase().slice(0, 500) });
  return createHash("sha256").update(normalized).digest("hex").slice(0, 24);
}

export function calculateReward(input: {
  completionQuality?: unknown;
  taskSuccess?: unknown;
  userFeedback?: unknown;
  verificationSuccess?: unknown;
  latencyScore?: unknown;
  retryCount?: unknown;
  safetyViolation?: unknown;
  outcome?: string;
}): { reward: number; components: Record<string, number> } {
  const outcomeSuccess = input.outcome === "success" ? 1 : 0;
  const taskSuccess =
    input.taskSuccess == null ? outcomeSuccess : unit(input.taskSuccess);
  const retryCount = Math.max(0, Number(input.retryCount || 0) || 0);
  const retryPenalty = clamp(retryCount / 3, 0, 1);
  const safetyPenalty = unit(input.safetyViolation);
  const components = {
    completionQuality: unit(input.completionQuality, outcomeSuccess),
    taskSuccess,
    userFeedback: signed(input.userFeedback),
    verificationSuccess: unit(input.verificationSuccess, outcomeSuccess),
    latencyScore: unit(input.latencyScore, 0.5),
    retryPenalty,
    safetyViolationPenalty: safetyPenalty,
  };
  const reward = clamp(
    0.35 * components.completionQuality +
      0.25 * components.taskSuccess +
      0.15 * components.userFeedback +
      0.1 * components.verificationSuccess +
      0.1 * components.latencyScore -
      0.15 * components.retryPenalty -
      0.1 * components.safetyViolationPenalty,
    -1,
    1,
  );
  return { reward, components };
}

export class SelfImprovementEngine {
  private enabled: boolean;
  private memory: MemoryIntegration | null;
  private readonly config: SelfImprovementConfig;
  private readonly llmCallFn: LLMCallFn;
  private readonly scope: Scope;
  private cycleRunning = false;
  private readonly recentErrors: string[] = [];
  private readonly random: () => number;

  readonly _circuitBreaker: CircuitBreaker = {
    tripped: false,
    errorRate: 0,
    totalCalls: 0,
    recentErrors: this.recentErrors,
    state: "closed",
  };

  constructor(
    memory: MemoryIntegration | null,
    _paths: unknown,
    llmCallFn: LLMCallFn,
    config: SelfImprovementConfig = {},
    options: { random?: () => number } = {},
  ) {
    this.memory = memory;
    this.random = options.random || Math.random;
    this.config = config;
    this.enabled = config.enabled ?? false;
    this.llmCallFn = llmCallFn;
    this.scope = {
      agentId: process.env.MIKI_AGENT_ID || "miki",
      ownerId: process.env.MIKI_OWNER_ID || "default-owner",
      workspaceId: process.env.MIKI_WORKSPACE_ID || "default-workspace",
    };
    const store = this.store();
    if (store) {
      const persisted = store.readPolicyState(this.scope);
      // Runtime config is the source of truth for the operational mode; keep
      // the durable state aligned without changing learned action statistics.
      if (persisted.mode !== modeOf(config)) {
        store.upsertPolicyState(this.scope, {
          ...persisted,
          mode: modeOf(config),
        });
      }
    }
  }

  private store(): LearningStore | null {
    return this.memory?.tkg?.learningStore ?? null;
  }

  private setCallResult(success: boolean, error?: unknown): void {
    const now = Date.now();
    this._circuitBreaker.totalCalls += 1;
    const windowMs = Math.max(10_000, Number(this.config.circuit_breaker_window_ms || 5 * 60_000));
    const recent = this.recentErrors.filter((item) => !item.startsWith("@"));
    this.recentErrors.length = 0;
    this.recentErrors.push(...recent.slice(0, 5));
    if (!success) this.recentErrors.unshift(`@${now} ${safeError(error)}`);
    const cutoff = now - windowMs;
    const active = this.recentErrors.filter((item) => Number(item.match(/^@(\d+)/)?.[1] || 0) >= cutoff);
    this.recentErrors.length = 0;
    this.recentErrors.push(...active.slice(0, 5));
    const errors = this.recentErrors.length;
    this._circuitBreaker.errorRate = errors / Math.max(1, Math.min(this._circuitBreaker.totalCalls, 10));
    if (success) {
      this.recentErrors.length = 0;
      this._circuitBreaker.state = "closed";
      this._circuitBreaker.tripped = false;
    }
    if (errors >= 3) { this._circuitBreaker.tripped = true; this._circuitBreaker.state = "open"; this._circuitBreaker.openedAt = now; }
    else if (this._circuitBreaker.state === "open" && now - Number(this._circuitBreaker.openedAt || 0) >= windowMs) this._circuitBreaker.state = "half_open";
    if (this._circuitBreaker.state === "closed") this._circuitBreaker.tripped = false;
  }

  private intervalMinutes(type: CycleType): number {
    const key =
      `${type === "prompt_tuning" ? "prompt_tuning" : type}_interval_minutes` as keyof SelfImprovementConfig;
    return positiveInt(
      this.config[key],
      type === "reflection" ? 60 : type === "optimization" ? 180 : 120,
    );
  }

  private cycleDue(type: CycleType): boolean {
    const windowMs = Math.max(10_000, Number(this.config.circuit_breaker_window_ms || 5 * 60_000));
    if (this._circuitBreaker.state === "open" && Date.now() - Number(this._circuitBreaker.openedAt || 0) >= windowMs) {
      this._circuitBreaker.state = "half_open";
      this._circuitBreaker.tripped = false;
    }
    if (!this.enabled || this._circuitBreaker.tripped || this.cycleRunning)
      return false;
    const store = this.store();
    if (!store) return false;
    const last = store.lastCycle(this.scope, type);
    if (!last) return true;
    const completedAt = String(last.completedAt || last.startedAt || "");
    const timestamp = Date.parse(completedAt);
    if (!Number.isFinite(timestamp)) return true;
    return Date.now() - timestamp >= this.intervalMinutes(type) * 60 * 1000;
  }

  _reflectionDue(): boolean {
    return this.cycleDue("reflection");
  }

  _tuningDue(): boolean {
    return this.cycleDue("prompt_tuning");
  }

  _optimizationDue(): boolean {
    return this.cycleDue("optimization");
  }

  private reflectionLimitReached(): boolean {
    const store = this.store();
    if (!store) return true;
    const limit = positiveInt(
      this.config.max_reflections_per_day ?? this.config.max_daily_reflections,
      12,
    );
    return (
      store.countCyclesSince(this.scope, "reflection", isoDaysAgo(1)) >= limit
    );
  }

  private aggregateActionStats(
    experiences: LearningExperience[],
  ): Record<string, Record<string, number>> {
    const result: Record<string, Record<string, number>> = {};
    for (const experience of experiences) {
      const action = experience.actionKey || "baseline";
      const current = result[action] || {
        count: 0,
        rewardSum: 0,
        averageReward: 0,
      };
      current.count += 1;
      current.rewardSum += Number(experience.reward) || 0;
      current.averageReward = current.rewardSum / current.count;
      result[action] = current;
    }
    return result;
  }

  private bestAction(
    stats: Record<string, Record<string, number>>,
  ): string | null {
    const minSamples = positiveInt(
      this.config.behavior_learning?.min_samples,
      3,
    );
    return (
      Object.entries(stats)
        .filter(([, value]) => value.count >= minSamples)
        .sort(
          ([, a], [, b]) =>
            b.averageReward - a.averageReward || b.count - a.count,
        )
        .map(([action]) => action)[0] ?? null
    );
  }

  chooseAction(input: {
    context?: string;
    candidates?: string[];
    baselineAction?: string;
    taskClass?: string;
    tools?: string[];
    modelId?: string;
  }): {
    actionKey: string;
    explored: boolean;
    propensity: number;
    decisionId?: string;
    contextBucket: string;
    policyVersion: number;
    reason: string;
  } {
    const store = this.store();
    const policy = store?.readPolicyState(this.scope) ?? { policyVersion: 1, mode: "observe", actionStats: {}, totalDecisions: 0 };
    const candidates = [...new Set((input.candidates || [input.baselineAction || "baseline"]).filter(Boolean))];
    const bucket = stableContextBucket(input);
    const activeSnapshot = store?.getActivePolicySnapshot?.(this.scope);
    const rawStats = ((activeSnapshot?.actionStats || policy.actionStats || {}) as Record<string, Record<string, number>>);
    const stats = Object.fromEntries(candidates.map((action) => {
      const contextual = rawStats[`${bucket}::${action}`] || rawStats[action];
      return [action, contextual || { count: 0, averageReward: 0, emaReward: 0, variance: 1 }];
    }));
    const minSamples = positiveInt(this.config.behavior_learning?.min_samples, 3);
    const floor = unit(this.config.behavior_learning?.exploration_floor, 0.02);
    const start = unit(this.config.behavior_learning?.exploration_rate, 0.1);
    const decay = Math.max(0, Math.min(1, Number(this.config.behavior_learning?.exploration_decay ?? 0.995)));
    const explorationRate = Math.max(floor, start * Math.pow(decay, Number(policy.totalDecisions || 0)));
    const scored = candidates.map((action) => {
      const item = stats[action] || {};
      const count = Number(item.count || 0);
      const mean = Number(item.emaReward ?? item.averageReward ?? 0);
      const variance = Math.max(0.0001, Number(item.variance ?? 1));
      const sample = mean + Math.sqrt(variance / Math.max(1, count)) * (this.random() * 2 - 1);
      return { action, count, value: sample };
    }).sort((a, b) => b.value - a.value);
    const learned = scored.find((item) => item.count >= minSamples)?.action;
    const explored = this.config.behavior_learning?.enabled !== false && candidates.length > 1 && this.random() < explorationRate;
    const actionKey = explored ? candidates[Math.floor(this.random() * candidates.length)] : (learned || input.baselineAction || candidates[0] || "baseline");
    const propensity = explored ? explorationRate / candidates.length + (1 - explorationRate) * (actionKey === learned ? 1 : 0) : (actionKey === learned ? 1 - explorationRate + explorationRate / candidates.length : explorationRate / candidates.length);
    const decision = store?.recordDecision?.({ scope: this.scope, contextBucket: bucket, contextSummary: input.context || "", candidates, chosenAction: actionKey, propensity: Math.max(0.0001, Math.min(1, propensity)), policyVersion: Number(policy.policyVersion || 1), mode: String(policy.mode || modeOf(this.config)), explored, metadata: { taskClass: input.taskClass || "unknown", tools: input.tools || [], modelId: input.modelId || null } });
    return { actionKey, explored, propensity: Math.max(0.0001, Math.min(1, propensity)), decisionId: decision?.id as string | undefined, contextBucket: bucket, policyVersion: Number(policy.policyVersion || 1), reason: explored ? "exploration" : learned ? "thompson_contextual" : "baseline_insufficient_samples" };
  }

  recordExperience(input: {
    scope?: Scope;
    runId?: string;
    sessionId?: string;
    taskId?: string;
    taskClass?: string;
    context?: string;
    contextHash?: string;
    actionKey?: string;
    actionPayload?: Record<string, unknown>;
    outcome?: string;
    reward?: number;
    rewardInput?: Parameters<typeof calculateReward>[0];
    modelId?: string;
    policyVersion?: number;
    idempotencyKey: string;
    metadata?: Record<string, unknown>;
  }): {
    stored: boolean;
    duplicate: boolean;
    reward: number;
    row: LearningExperience;
  } | null {
    const store = this.store();
    if (!store) return null;
    const rewardResult = input.rewardInput
      ? calculateReward(input.rewardInput)
      : { reward: clamp(Number(input.reward || 0), -1, 1), components: {} };
    const recordInput = {
      scope: input.scope || this.scope,
      runId: input.runId,
      sessionId: input.sessionId,
      taskId: input.taskId,
      taskClass: input.taskClass,
      contextSummary: input.context || "",
      contextHash: input.contextHash || contextHash(input.context || ""),
      actionKey: input.actionKey || "baseline",
      actionPayload: input.actionPayload || {},
      outcome: input.outcome || "unknown",
      reward: rewardResult.reward,
      rewardComponents: rewardResult.components,
      modelId: input.modelId,
      policyVersion: input.policyVersion,
      idempotencyKey: input.idempotencyKey,
      metadata: input.metadata || {},
    };
    const result = store.recordExperienceAndUpdatePolicy
      ? store.recordExperienceAndUpdatePolicy(recordInput)
      : store.recordExperience(recordInput);

    // Update only after a newly stored experience. Duplicate retries must not
    // bias the bandit statistics or advance its decision count.
    if (result.stored && !store.recordExperienceAndUpdatePolicy && this.config.behavior_learning?.enabled !== false) {
      const policy = store.readPolicyState(input.scope || this.scope);
      const actionStats = {
        ...((policy.actionStats || {}) as Record<
          string,
          Record<string, number>
        >),
      };
      const actionKey = input.actionKey || "baseline";
      const previous = actionStats[actionKey] || {
        count: 0,
        rewardSum: 0,
        averageReward: 0,
      };
      const count = Number(previous.count || 0) + 1;
      const rewardSum = Number(previous.rewardSum || 0) + rewardResult.reward;
      actionStats[actionKey] = {
        count,
        rewardSum,
        averageReward: rewardSum / count,
      };
      const totalDecisions = Number(policy.totalDecisions || 0) + 1;
      const averageReward =
        (Number(policy.averageReward || 0) * (totalDecisions - 1) +
          rewardResult.reward) /
        totalDecisions;
      store.upsertPolicyState(input.scope || this.scope, {
        ...policy,
        actionStats,
        totalDecisions,
        averageReward,
      });
    }
    return { ...result, reward: rewardResult.reward };
  }

  private async callForAnalysis(
    experiences: LearningExperience[],
  ): Promise<string | null> {
    if (!this.llmCallFn || experiences.length === 0) return null;
    try {
      const response = await this.llmCallFn([
        {
          role: "system",
          content:
            "You review an autonomous computer-operator agent's recent work. Each item has the task (context), its outcome, a reward and why it was accepted or rejected. Find ONE concrete, reusable lesson the agent should follow next time (what to do or avoid, in one short imperative sentence, max 200 characters). Return JSON with keys: finding (the lesson), confidence (0-1), recommendation (optional, one short sentence). If the items show no real pattern, return an empty finding. Do not propose code, credentials, shell commands, or external side effects.",
        },
        {
          role: "user",
          content: JSON.stringify(
            experiences.slice(0, 20).map((item) => ({
              // The task and the acceptance reason carry the lesson; the action key is usually just a hash.
              task: String(item.contextSummary ?? "").replace(/\s+/g, " ").slice(0, 240),
              outcome: item.outcome,
              reward: item.reward,
              taskClass: item.taskClass,
              why: acceptanceReason(item.actionPayload),
            })),
          ),
        },
      ]);
      return response.choices?.[0]?.message?.content?.slice(0, 2000) || null;
    } catch (error) {
      this.setCallResult(false, error);
      return null;
    }
  }

  private async runCycle(
    type: CycleType,
    force = false,
  ): Promise<Record<string, unknown>> {
    const store = this.store();
    if (!this.enabled)
      return { status: "disabled", cycleType: type, cycleId: null };
    if (!store)
      return {
        status: "degraded",
        cycleType: type,
        cycleId: null,
        degradedReason: "durable_memory_unavailable",
      };
    if (this._circuitBreaker.tripped)
      return {
        status: "degraded",
        cycleType: type,
        cycleId: null,
        degradedReason: "circuit_breaker_tripped",
      };
    if (this.cycleRunning)
      return {
        status: "skipped",
        cycleType: type,
        cycleId: null,
        reason: "cycle_already_running",
      };
    if (!force && !this.cycleDue(type))
      return {
        status: "skipped",
        cycleType: type,
        cycleId: null,
        reason: "not_due",
      };
    if (type === "reflection" && this.reflectionLimitReached())
      return {
        status: "skipped",
        cycleType: type,
        cycleId: null,
        reason: "daily_reflection_limit",
      };

    this.cycleRunning = true;
    let cycle: Record<string, unknown> | null = null;
    try {
      cycle = store.startCycle(this.scope, type, { mode: modeOf(this.config) });
      const experiences = store.listExperiences(this.scope, {
        limit: 100,
        since: isoDaysAgo(7),
      });
      if (experiences.length === 0) {
        const finished = store.finishCycle(String(cycle?.id || "cycle-unavailable"), {
          status: "skipped",
          inputCount: 0,
          outputCount: 0,
          metadata: { reason: "no_experiences" },
        });
        this.setCallResult(true);
        return {
          ...finished,
          cycleType: type,
          inputCount: 0,
          outputCount: 0,
          reason: "no_experiences",
        };
      }
      const stats = store.getExperienceStats(this.scope, {
        since: isoDaysAgo(7),
      });
      const maxDraftNotes = positiveInt(
        this.config.behavior_learning?.max_draft_notes,
        3,
      );
      if (
        (type === "reflection" || type === "prompt_tuning") &&
        store
          .listProposals(this.scope, {
            status: "draft",
            limit: maxDraftNotes + 1,
          })
          .filter(Boolean).length >= maxDraftNotes
      ) {
        const finished = store.finishCycle(String(cycle?.id || "cycle-unavailable"), {
          status: "skipped",
          inputCount: experiences.length,
          outputCount: 0,
          metadata: { reason: "draft_limit" },
        });
        this.setCallResult(true);
        return {
          ...finished,
          cycleType: type,
          inputCount: experiences.length,
          outputCount: 0,
          reason: "draft_limit",
        };
      }
      const actionStats = this.aggregateActionStats(experiences);
      const bestAction = this.bestAction(actionStats);
      const analysis =
        type === "reflection" ? await this.callForAnalysis(experiences) : null;
      let outputCount = 0;
      let proposal: Record<string, unknown> | null = null;
      let autoApplied = false;

      if (type === "optimization") {
        const policy = store.readPolicyState(this.scope);
        const nextVersion = Number(policy.policyVersion || 1) + 1;
        const snapshot = store.createPolicySnapshot?.(this.scope, {
          policyVersion: nextVersion,
          actionStats,
          metadata: { lastOptimizationCycle: cycle.id, averageReward: Number(stats.averageReward || 0), baselineAction: bestAction || policy.baselineAction || "baseline" },
        });
        proposal = store.createProposal({
          scope: this.scope,
          kind: "policy",
          basePolicyVersion: nextVersion,
          payload: {
            recommendedAction: bestAction || "baseline",
            actionStats,
            mode: modeOf(this.config),
          },
          evidenceIds: experiences.slice(0, 20).map((item) => item.id),
          status: "pending_approval",
          metadata: { cycleId: cycle.id },
        });
        autoApplied = this.autoApplyProposal(store, proposal, snapshot ? String(snapshot.id) : undefined);
        outputCount = 1;
      } else if (type === "reflection" || type === "prompt_tuning") {
        proposal = store.createProposal({
          scope: this.scope,
          kind: type === "reflection" ? "reflection" : "prompt_tuning",
          basePolicyVersion: Number(
            store.readPolicyState(this.scope).policyVersion || 1,
          ),
          payload: {
            finding:
              type === "reflection"
                ? analysis ||
                  "Deterministic reward and outcome summary generated."
                : "Prompt tuning requires a draft review before any application.",
            bestAction,
            actionStats,
            evidenceSummary: stats,
          },
          evidenceIds: experiences.slice(0, 20).map((item) => item.id),
          // Auto-applied notes skip "draft": a draft cannot be approved, and drafts that never leave
          // "draft" would block every later reflection (draft_limit).
          status: this.autoApplyEnabled() ? "pending_approval" : "draft",
          metadata: { cycleId: cycle.id },
        });
        autoApplied = this.autoApplyProposal(store, proposal);
        outputCount = proposal ? 1 : 0;
      }

      store.pruneExperiences?.(this.scope, this.config.behavior_learning?.retention_days || 90);
      const finished = store.finishCycle(String(cycle?.id || "cycle-unavailable"), {
        status: this._circuitBreaker.tripped ? "degraded" : "completed",
        inputCount: experiences.length,
        outputCount,
        metadata: {
          proposalId: proposal?.id || null,
          autoApplied,
          policyVersion: store.readPolicyState(this.scope).policyVersion,
        },
      });
      this.setCallResult(true);
      return {
        ...finished,
        cycleType: type,
        inputCount: experiences.length,
        outputCount,
        proposal,
        policyVersion: store.readPolicyState(this.scope).policyVersion,
      };
    } catch (error) {
      this.setCallResult(false, error);
      const finished = store.finishCycle(String(cycle?.id || "cycle-unavailable"), {
        status: "failed",
        error: safeError(error),
      });
      return { ...finished, cycleType: type, error: safeError(error) };
    } finally {
      this.cycleRunning = false;
    }
  }

  /** Proposals are approved and applied by config (not by a person) only in apply mode with auto_apply_optimizations on. */
  private autoApplyEnabled(): boolean {
    return this.config.auto_apply_optimizations === true && modeOf(this.config) === "apply";
  }

  /**
   * Auto-apply only well-supported, low-drift proposals. Prompt-tuning proposals always
   * remain review-only; policy changes need minimum evidence for both the winner and a comparator.
   */
  private autoApplyProposal(store: LearningStore, proposal: Record<string, unknown> | null, snapshotId?: string): boolean {
    if (!proposal || !this.autoApplyEnabled()) return false;
    const minSamples = positiveInt(this.config.behavior_learning?.min_samples, 3);
    const evidenceIds = Array.isArray(proposal.evidenceIds) ? [...new Set(proposal.evidenceIds.map(String))] : [];
    if (evidenceIds.length < minSamples) return false;
    if (proposal.kind === "prompt_tuning") return false;
    const drift = Number(proposal.driftPercent ?? proposal.drift_percent ?? 0);
    const maxDrift = Math.max(0, Number(this.config.guardrails?.max_prompt_drift_percent ?? 10));
    if (this.config.guardrails?.enabled !== false && Number.isFinite(drift) && drift > maxDrift) return false;
    if (proposal.kind === "policy") {
      const payload = proposal.payload && typeof proposal.payload === "object" ? proposal.payload as Record<string, unknown> : {};
      const stats = payload.actionStats && typeof payload.actionStats === "object" ? payload.actionStats as Record<string, { count?: unknown }> : {};
      const eligible = Object.entries(stats).filter(([, value]) => Number(value?.count || 0) >= minSamples);
      const winner = String(payload.recommendedAction || "");
      if (eligible.length < 2 || !winner || Number(stats[winner]?.count || 0) < minSamples) return false;
    }
    try {
      const proposalId = String(proposal.id);
      const approved = store.approveProposal?.(this.scope, proposalId, "auto-approved-by-config");
      if (!approved || approved.status !== "approved") return false;
      const applied = store.applyProposal?.(this.scope, proposalId);
      if (!applied || applied.status !== "applied") return false;
      if (snapshotId && !store.promotePolicySnapshot?.(this.scope, snapshotId, "auto-approved-by-config")) return false;
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Applied reflection findings as short advisory lines for the next turn's prompt.
   * Empty when learning is off or nothing has been applied yet.
   */
  getLearnedGuidance(): string {
    const store = this.store();
    if (!store || !this.enabled || this.config.behavior_learning?.enabled === false) return "";
    const limit = positiveInt(this.config.behavior_learning?.max_draft_notes, 3);
    const notes: string[] = [];
    for (const proposal of store.listProposals(this.scope, { status: "applied", limit: 50 })) {
      if (!proposal || proposal.kind !== "reflection") continue;
      const note = findingText((proposal.payload as Record<string, unknown> | undefined)?.finding);
      if (!note || PLACEHOLDER_FINDINGS.has(note) || notes.includes(note)) continue;
      notes.push(note);
      if (notes.length >= limit) break;
    }
    return notes.map((note) => `- ${note}`).join("\n");
  }

  getAccumulatedTunings(): string[] {
    const store = this.store();
    if (!store) return [];
    return store
      .listProposals(this.scope, { status: "draft" })
      .filter(Boolean)
      .map((item) => JSON.stringify(item));
  }

  getLearningStats(): Record<string, unknown> {
    const store = this.store();
    if (!store)
      return {
        totalSuggestions: 0,
        appliedCount: 0,
        rewards: [],
        degradedReason: "durable_memory_unavailable",
      };
    const stats = store.getExperienceStats(this.scope, {
      since: isoDaysAgo(30),
    });
    const applied = store
      .listProposals(this.scope, { status: "applied", limit: 200 })
      .filter(Boolean).length;
    return {
      totalSuggestions: Number(stats.total || 0),
      appliedCount: applied,
      rewards: [Number(stats.averageReward || 0)],
      actions: stats.actions || [],
      outcomes: stats.outcomes || [],
    };
  }

  getStatus(): Record<string, unknown> {
    const store = this.store();
    const policy = store?.readPolicyState(this.scope);
    const learning = this.getLearningStats();
    const mode = modeOf(this.config);
    return {
      enabled: this.enabled,
      degraded: !store,
      degradedReason: store ? null : "durable_memory_unavailable",
      reflectionDue: this._reflectionDue(),
      tuningDue: this._tuningDue(),
      optimizationDue: this._optimizationDue(),
      reflectionsToday:
        store?.countCyclesSince(this.scope, "reflection", isoDaysAgo(1)) || 0,
      accumulatedTunings:
        store
          ?.listProposals(this.scope, { status: "draft", limit: 100 })
          .filter(Boolean).length || 0,
      circuitBreaker: {
        ...this._circuitBreaker,
        recentErrors: this.recentErrors.map((item) => item.replace(/^@\d+\s*/, "")),
      },
      learning,
      behaviorLearning: {
        enabled:
          this.config.behavior_learning?.enabled !== false && Boolean(store),
        mode,
        decisions: Number(policy?.totalDecisions || 0),
        averageReward: Number(policy?.averageReward || 0),
        bestActions: policy?.baselineAction ? [policy.baselineAction] : [],
        policyVersion: Number(policy?.policyVersion || 1),
        explorationRate: unit(
          this.config.behavior_learning?.exploration_rate,
          0.1,
        ),
        minSamples: positiveInt(this.config.behavior_learning?.min_samples, 3),
      },
      latestCycles: {
        reflection: store?.lastCycle(this.scope, "reflection") || null,
        promptTuning: store?.lastCycle(this.scope, "prompt_tuning") || null,
        optimization: store?.lastCycle(this.scope, "optimization") || null,
      },
    };
  }

  async runReflectionCycle(
    options: { force?: boolean } = {},
  ): Promise<Record<string, unknown>> {
    return this.runCycle("reflection", options.force === true);
  }

  async runOptimizationCycle(
    options: { force?: boolean; apply?: boolean } = {},
  ): Promise<Record<string, unknown>> {
    if (options.apply === true) {
      if (modeOf(this.config) !== "apply") {
        return {
          status: "rejected",
          cycleType: "optimization",
          cycleId: null,
          reason: "apply_mode_required",
        };
      }
      if (this.config.auto_apply_optimizations !== true) {
        return {
          status: "rejected",
          cycleType: "optimization",
          cycleId: null,
          reason: "auto_apply_disabled",
        };
      }
      // The cycle approves and applies its own proposal under the config switch.
      return this.runCycle("optimization", options.force === true);
    }
    return this.runCycle("optimization", options.force === true);
  }

  async runPromptTuningCycle(
    options: { force?: boolean } = {},
  ): Promise<Record<string, unknown>> {
    return this.runCycle("prompt_tuning", options.force === true);
  }
}
