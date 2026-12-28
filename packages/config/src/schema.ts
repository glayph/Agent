import { z } from "zod";

export const CURRENT_CONFIG_SCHEMA_VERSION = 1;

const JsonRecordSchema = z.record(z.string(), z.unknown());
const PrimitiveConfigValueSchema = z.union([
  z.string(),
  z.number(),
  z.boolean(),
  z.null(),
]);

const SUPPORTED_CHANNEL_NAMES = new Set([
  "telegram",
  "discord",
  "slack",
  "feishu",
  "dingtalk",
  "line",
  "qq",
  "matrix",
  "irc",
  "onebot",
  "mqtt",
  "whatsapp",
  "miki",
  "weixin",
  "wecom",
]);

const SUPPORTED_WEB_SEARCH_PROVIDERS = new Set([
  "native",
  "brave",
  "duckduckgo",
  "exa",
  "firecrawl",
  "gemini",
  "grok",
  "xai",
  "kimi",
  "minimax",
  "ollama",
  "perplexity",
  "searx",
  "searxng",
  "serpapi",
  "serper",
  "tavily",
  "bing",
  "glm_search",
  "baidu_search",
]);

const UNSAFE_MCP_ENV_KEYS = new Set([
  "NODE_OPTIONS",
  "ELECTRON_RUN_AS_NODE",
  "LD_PRELOAD",
  "DYLD_INSERT_LIBRARIES",
  "DYLD_LIBRARY_PATH",
  "PYTHONPATH",
  "GIT_ASKPASS",
  "SSH_ASKPASS",
]);

const MCPTransportSchema = z.enum(["stdio", "sse", "http", "streamable_http"]);

const SecretRefSchema = z
  .object({
    secret_ref: z.string().min(1),
  })
  .passthrough();

const HeaderValueSchema = z.union([z.string(), SecretRefSchema, z.null()]);

const MCPServerSchema = z
  .object({
    enabled: z.boolean().optional(),
    deferred: z.boolean().optional(),
    type: MCPTransportSchema.optional(),
    command: z.string().optional(),
    args: z.array(z.string()).optional(),
    env: z.record(z.string(), PrimitiveConfigValueSchema).optional(),
    env_file: z.string().nullable().optional(),
    url: z.string().optional(),
    headers: z.record(z.string(), HeaderValueSchema).optional(),
  })
  .passthrough();

const ToolsSchema = z
  .object({
    auto_approve_safe: z.boolean().optional(),
    /** Disable all agent tool approval prompts in a separately isolated owner environment. */
    auto_approve_all: z.boolean().optional(),
    require_confirm_destructive: z.boolean().optional(),
    require_confirm_computer_use: z.boolean().optional(),
    cron: z
      .object({
        allow_command: z.boolean().optional(),
        exec_timeout_minutes: z.number().int().min(0).max(1440).optional(),
      })
      .passthrough()
      .optional(),
    exec: z
      .object({
        enabled: z.boolean().optional(),
        allow_remote: z.boolean().optional(),
        enable_deny_patterns: z.boolean().optional(),
        custom_allow_patterns: z.array(z.string()).optional(),
        custom_deny_patterns: z.array(z.string()).optional(),
        timeout_seconds: z.number().int().min(0).optional(),
      })
      .passthrough()
      .optional(),
    mcp: z
      .object({
        enabled: z.boolean().optional(),
        discovery: z
          .object({
            enabled: z.boolean().optional(),
            ttl: z.number().int().min(1).max(86400).optional(),
            max_search_results: z.number().int().min(1).max(100).optional(),
            use_bm25: z.boolean().optional(),
            use_regex: z.boolean().optional(),
          })
          .passthrough()
          .optional(),
        servers: z.record(z.string(), MCPServerSchema).optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

const WebSearchProviderSchema = z
  .object({
    id: z.string().min(1),
    label: z.string().optional(),
    configured: z.boolean().optional(),
    current: z.boolean().optional(),
    requires_auth: z.boolean().optional(),
  })
  .passthrough();

const WebSearchProviderSettingsSchema = z
  .object({
    enabled: z.boolean().optional(),
    max_results: z.number().int().min(1).max(50).optional(),
    base_url: z.string().optional(),
    api_key: z.string().optional(),
    api_key_set: z.boolean().optional(),
    model: z.string().optional(),
  })
  .passthrough();

const WebSearchOptimizationSchema = z
  .object({
    cache_enabled: z.boolean().optional(),
    cache_ttl_ms: z.number().int().min(0).max(86400000).optional(),
    snippet_chars: z.number().int().min(120).max(1000).optional(),
  })
  .passthrough();

const WebSearchSchema = z
  .object({
    execution_mode: z.enum(["local", "cloud", "api", "auto"]).optional(),
    provider: z.string().min(1).optional(),
    current_service: z.string().min(1).optional(),
    prefer_native: z.boolean().optional(),
    proxy: z.string().optional(),
    optimization: WebSearchOptimizationSchema.optional(),
    providers: z.array(WebSearchProviderSchema).optional(),
    settings: z.record(z.string(), WebSearchProviderSettingsSchema).optional(),
  })
  .passthrough();

/**
 * Local speech-to-text uses whisper.cpp. Audio is never forwarded to a cloud
 * provider implicitly. With `auto_install` (default) the official whisper.cpp
 * model is downloaded (SHA-1 verified) the first time the Voice button is used
 * and no runtime is ready; otherwise an operator must provide an endpoint or
 * an executable/model pair.
 */
export const SpeechToTextModelSchema = z
  .object({
    id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/),
    name: z.string().min(1).max(120),
    transport: z.enum(["endpoint", "cli"]),
    enabled: z.boolean().default(true),
    endpoint: z.string().url().optional(),
    executable: z.string().min(1).optional(),
    model: z.string().min(1).optional(),
  })
  .passthrough();

export const SpeechToTextSchema = z
  .object({
    enabled: z.boolean().default(false),
    provider: z.literal("whisper.cpp").default("whisper.cpp"),
    endpoint: z.string().url().optional(),
    executable: z.string().min(1).optional(),
    model: z.string().min(1).optional(),
    active_model_id: z.string().min(1).optional(),
    /**
     * When true (default), the first Voice-button use downloads the default
     * whisper.cpp model automatically if no local runtime is ready yet.
     */
    auto_install: z.boolean().default(true),
    default_model_id: z
      .string()
      .regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/)
      .default("base"),
    models: z.array(SpeechToTextModelSchema).default([]),
    language: z
      .string()
      .regex(/^[A-Za-z][A-Za-z0-9-]{0,19}$/)
      .default("auto"),
    max_audio_seconds: z.number().int().min(1).max(3600).default(300),
    max_file_mb: z.number().int().min(1).max(50).default(25),
    timeout_ms: z.number().int().min(1000).max(300000).default(120000),
    concurrency: z.number().int().min(1).max(4).default(1),
    retain_audio: z.boolean().default(false),
  })
  .passthrough();

export type SpeechToTextModel = z.infer<typeof SpeechToTextModelSchema>;
export type SpeechToTextSettings = z.infer<typeof SpeechToTextSchema>;

const AgentResourceSchema = z
  .object({
    mode: z.enum(["eco", "balanced", "performance"]).optional(),
    message_history_limit: z.number().int().min(1).max(50).optional(),
    web_search_max_calls_per_turn: z.number().int().min(1).max(5).optional(),
    max_context_chars: z.number().int().min(8000).max(200000).optional(),
    system_index_limit: z.number().int().min(0).max(20).optional(),
    system_index_cache_ttl_ms: z.number().int().min(0).max(300000).optional(),
    tool_warmup_enabled: z.boolean().optional(),
    quality_retry_limit: z.number().int().min(0).max(5).optional(),
    max_tool_iterations: z.number().int().min(1).max(1000).optional(),
    max_wall_time_ms: z.number().int().min(0).max(86400000).optional(),
    inactivity_timeout_ms: z.number().int().min(0).max(86400000).optional(),
    background_task_inactivity_timeout_ms: z.number().int().min(0).max(86400000).optional(),
  })
  .passthrough();

// Step 02 — OpenClaw-style file memory (MEMORY.md, memory/*.md,
// compaction). Every field is optional and independently bounded so a
// partial or garbled config block still resolves to safe defaults.
const AgentMemoryFilesCompactionSchema = z
  .object({
    enabled: z.boolean().optional(),
    trigger_percent: z.number().min(30).max(95).optional(),
    min_messages: z.number().int().min(3).max(200).optional(),
    keep_recent: z.number().int().min(2).max(100).optional(),
    max_summary_chars: z.number().int().min(500).max(20000).optional(),
    flush_enabled: z.boolean().optional(),
    flush_margin_percent: z.number().int().min(1).max(40).optional(),
  })
  .passthrough();

const AgentMemoryFilesWriterSchema = z
  .object({
    max_slow_queue: z.number().int().min(1).max(1000).optional(),
  })
  .passthrough();

const AgentMemoryFilesSchema = z
  .object({
    enabled: z.boolean().optional(),
    dir: z.string().optional(),
    bootstrap_max_chars: z.number().int().min(500).max(50000).optional(),
    memory_md_max_chars: z.number().int().min(200).max(40000).optional(),
    recent_days: z.number().int().min(1).max(30).optional(),
    index_max_entries: z.number().int().min(0).max(30).optional(),
    summarizer: z.enum(["auto", "llm", "heuristic"]).optional(),
    summary_timeout_ms: z.number().int().min(1000).max(300000).optional(),
    summary_turns: z.number().int().min(2).max(200).optional(),
    session_idle_minutes: z.number().int().min(0).max(10080).optional(),
    min_turns_for_summary: z.number().int().min(1).max(50).optional(),
    writer: AgentMemoryFilesWriterSchema.optional(),
    compaction: AgentMemoryFilesCompactionSchema.optional(),
  })
  .passthrough();

// The one global memory shared by every channel. Only the owner's own channels
// (web chat, CLI) read and write it; another platform's sender is the owner only
// when listed here as "<platform>:<sender id>", e.g. "telegram:123456789".
const AgentMemoryGlobalSchema = z
  .object({
    owner_peers: z.array(z.string().min(1).max(200)).max(100).optional(),
    // Background extraction of entities and relations from stored paragraphs. It spends
    // model tokens, so it is off unless enabled. `model` picks a cheaper model than chat.
    extraction: z
      .object({
        enabled: z.boolean().optional(),
        model: z.string().max(200).optional(),
        batch_size: z.number().int().min(1).max(10).optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

const AgentMemorySchema = z
  .object({
    global: AgentMemoryGlobalSchema.optional(),
    short_term_limit: z.number().int().min(1).max(200).optional(),
    long_term_enabled: z.boolean().optional(),
    auto_summarize: z.boolean().optional(),
    message_retention_days: z
      .number()
      .int()
      .min(1)
      .max(3650)
      .nullable()
      .optional(),
    vector_search_threshold: z.number().min(0).max(1).optional(),
    consolidation_batch_size: z.number().int().min(1).max(100).optional(),
    consolidation_debounce_ms: z
      .number()
      .int()
      .min(1000)
      .max(3600000)
      .optional(),
    max_context_memories: z.number().int().min(0).max(30).optional(),
    max_context_facts: z.number().int().min(0).max(30).optional(),
    max_context_chars: z.number().int().min(500).max(50000).optional(),
    prune_low_value_facts: z.boolean().optional(),
    fact_prune_threshold: z.number().min(0).max(1).optional(),
    fact_prune_min_age_days: z.number().int().min(1).max(3650).optional(),
    files: AgentMemoryFilesSchema.optional(),
  })
  .passthrough();

/**
 * Step 03 model router (`agent.model_router`): lane profiles, per-role
 * bindings, credential-rotation profiles and the failover switch.
 *
 * Validation here is deliberately shallow. The router's own resolver
 * `resolveModelRouterConfig` in packages/core/src/plugins/providers/model-router.ts parses
 * the nested values defensively and drops malformed entries, so a typo in one
 * lane never rejects the whole agent config. Shape (all optional):
 *
 *   enabled: boolean            # false → single attempt, no fallback chain
 *   max_attempts: number        # finite routed models including primary (default 4, max 8)
 *   allow_cloud_fallback: bool  # explicit opt-in for local prompt egress to cloud fallback models
 *   lanes:   { <lane>: "provider/model" | { primary, fallbacks: [..] } }
 *   roles:   { <specialistId>: "<lane>" | { primary, fallbacks: [..] } }
 *   credential_profiles: { <providerId>: [SECRET_NAME, ..] }   # names only
 */
const AgentModelRouterSchema = z.record(z.string(), z.unknown());

const AgentBlockSchema = z
  .object({
    name: z.string().min(1).optional(),
    project: z.string().optional(),
    persona: z.string().optional(),
    // Overrides where the SOUL/AGENTS/USER identity files live
    // (default: RuntimePaths.identityDir,
    // i.e. <sourceDir>/identity in dev mode). See packages/gateway/src/agent/identity-prompt.ts.
    identity: z
      .object({
        path: z.string().optional(),
      })
      .passthrough()
      .optional(),
    language: z.string().optional(),
    timezone: z.string().optional(),
    verify_actions: z.boolean().optional(),
    always_plan: z.boolean().optional(),
    pre_action_verify: z.boolean().optional(),
    pre_action_double_check: z.boolean().optional(),
    verification_scope: z.enum(["all", "risky"]).optional(),
    pre_action_updates: z.boolean().optional(),
    browser: z
      .object({
        clear_state_every_n_navigations: z.number().int().min(1).optional(),
        chrome_path: z.string().nullable().optional(),
      })
      .passthrough()
      .optional(),
    resource: AgentResourceSchema.optional(),
    // Accuracy: a tool-using run checks its draft answer against the tool
    // evidence and revises once on a concrete problem (one extra model call).
    // Dynamic budget: a run that reaches its turn / tool-call limit while its
    // newest tool calls are still succeeding gets a bounded extension.
    dynamic_budget: z
      .object({
        enabled: z.boolean().optional(),
        extension_turns: z.number().int().min(1).optional(),
        max_extensions: z.number().int().min(0).optional(),
      })
      .passthrough()
      .optional(),
    self_check: z
      .object({
        enabled: z.boolean().optional(),
        max_revisions: z.number().int().min(0).max(2).optional(),
        min_tool_calls: z.number().int().min(1).max(50).optional(),
      })
      .passthrough()
      .optional(),
    memory: AgentMemorySchema.optional(),
    model_router: AgentModelRouterSchema.optional().catch(undefined),
    security: z
      .object({
        // Miki is a systemwide agent: system_access defaults to "full".
        // "workspace_only" / "isolated" are optional operator-chosen
        // restrictions. tools.auto_approve_all suppresses per-tool confirmation
        // prompts only when this application is running inside an operator-managed VM.
        restricted: z.boolean().optional(),
        bypass_restrictions: z.boolean().default(false),
        system_access: z
          .enum(["full", "workspace_only", "isolated"])
          .default("full"),
        sandbox_mode: z.boolean().default(true),
        risk_acceptance: z.boolean().optional(),
        privileged_account_required: z.boolean().optional(),
        audit_logging: z.boolean().optional(),
        approval_note: z.string().optional(),
      })
      .passthrough()
      .superRefine((security, context) => {
        const unrestrictedOverride = security.bypass_restrictions === true || security.sandbox_mode === false;
        if (!unrestrictedOverride) return;
        if (security.risk_acceptance !== true) {
          context.addIssue({ code: z.ZodIssueCode.custom, path: ["risk_acceptance"], message: "Unrestricted mode requires explicit risk_acceptance: true." });
        }
        if (security.audit_logging !== true) {
          context.addIssue({ code: z.ZodIssueCode.custom, path: ["audit_logging"], message: "Unrestricted mode requires audit_logging: true." });
        }
        if (typeof security.approval_note !== "string" || security.approval_note.trim().length < 12) {
          context.addIssue({ code: z.ZodIssueCode.custom, path: ["approval_note"], message: "Unrestricted mode requires an approval_note of at least 12 characters." });
        }
      })
      .optional(),
  })
  .passthrough();

const FileExecutionSchema = z
  .object({
    /** Enable file_run and skill_run only after an explicit owner opt-in. */
    execution_enabled: z.boolean().optional(),
    /** These are separate grants; disabling approval prompts never implies these permissions. */
    allow_inherit_environment: z.boolean().optional(),
    allow_sensitive_paths: z.boolean().optional(),
    allow_hidden_paths: z.boolean().optional(),
    allow_workspace_root_mutation: z.boolean().optional(),
  })
  .passthrough();

const EvolutionSchema = z
  .object({
    enabled: z.boolean().optional(),
    mode: z.enum(["observe", "draft", "apply"]).default("observe"),
    min_task_count: z.number().int().min(1).max(1000).optional(),
    min_success_ratio: z.number().min(0).max(1).optional(),
    cold_path_trigger: z.string().optional(),
    cold_path_times: z.array(z.string()).optional(),
    state_dir: z.string().nullable().optional(),
  })
  .passthrough();

const BehaviorLearningSchema = z
  .object({
    enabled: z.boolean().default(true),
    mode: z.enum(["observe", "draft", "apply"]).default("draft"),
    exploration_rate: z.number().min(0).max(1).default(0.1),
    min_samples: z.number().int().min(1).max(1000).default(3),
    max_draft_notes: z.number().int().min(0).max(50).default(3),
  })
  .passthrough();

export const RuntimeConfigSchema = z
  .object({
    schema_version: z.number().int().min(1).optional(),
    agent: AgentBlockSchema.optional(),
    self_improvement: z
      .object({
        enabled: z.boolean().optional(),
        reflection_interval_minutes: z
          .number()
          .int()
          .min(1)
          .max(1440)
          .optional(),
        optimization_interval_minutes: z
          .number()
          .int()
          .min(1)
          .max(1440)
          .optional(),
        prompt_tuning_interval_minutes: z
          .number()
          .int()
          .min(1)
          .max(1440)
          .optional(),
        max_daily_reflections: z.number().int().min(1).max(100).optional(),
        max_reflections_per_day: z.number().int().min(1).max(100).optional(),
        auto_apply_optimizations: z.boolean().optional(),
        drift_threshold: z.number().min(0).max(1).optional(),
        guardrails: z
          .object({
            enabled: z.boolean().optional(),
            max_prompt_drift_percent: z.number().min(1).max(100).optional(),
          })
          .passthrough()
          .optional(),
        behavior_learning: BehaviorLearningSchema.prefault({}),
      })
      .passthrough()
      .optional(),
    concurrency: z
      .object({
        maxConcurrentTasks: z.number().int().min(1).optional(),
        maxBackgroundJobs: z.number().int().min(1).optional(),
        adaptiveResourceManagement: z.boolean().optional(),
        minFreeMemoryRatio: z.number().min(0.03).max(0.5).optional(),
        minFreeDiskRatio: z.number().min(0.01).max(0.5).optional(),
        highLoadPerCpu: z.number().min(0.5).max(8).optional(),
        criticalLoadPerCpu: z.number().min(0.75).max(16).optional(),
        maxParallelToolCalls: z.number().int().min(1).optional(),
        toolLockTimeoutMs: z.number().int().min(0).optional(),
        taskQueueSize: z.number().int().min(1).optional(),
        schedulerIntervalMs: z.number().int().min(10).max(60000).optional(),
        maxScheduledTaskAttempts: z.number().int().min(1).optional(),
        retryBaseDelayMs: z.number().int().min(100).max(3600000).optional(),
        retryMaxDelayMs: z.number().int().min(100).max(86400000).optional(),
        recoveryStaleAfterMs: z
          .number()
          .int()
          .min(1000)
          .max(86400000)
          .optional(),
      })
      .passthrough()
      .optional(),
    heartbeat: JsonRecordSchema.optional(),
    autonomy: JsonRecordSchema.optional(),
    skill_governance: JsonRecordSchema.optional(),
    messaging: JsonRecordSchema.optional(),
    agents: JsonRecordSchema.optional(),
    session: JsonRecordSchema.optional(),
    evolution: EvolutionSchema.optional(),
    tools: JsonRecordSchema.optional(),
    models: z.array(JsonRecordSchema).optional(),
    devices: JsonRecordSchema.optional(),
    channels: JsonRecordSchema.optional(),
    channel_list: JsonRecordSchema.optional(),
    web_search: WebSearchSchema.optional(),
    speech_to_text: SpeechToTextSchema.optional(),
  })
  .extend({
    tools: ToolsSchema.optional(),
  })
  .passthrough();

export type RuntimeConfig = z.infer<typeof RuntimeConfigSchema>;

export interface ConfigValidationIssue {
  path: string;
  message: string;
  code: string;
}

export interface ConfigValidationResult {
  valid: boolean;
  config: RuntimeConfig;
  errors: ConfigValidationIssue[];
  warnings: ConfigValidationIssue[];
}

export interface RuntimeConfigValidationOptions {
  allowedChannelNames?: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function cloneRecord(value: Record<string, unknown>): Record<string, unknown> {
  return JSON.parse(JSON.stringify(value)) as Record<string, unknown>;
}

function issue(
  path: string,
  message: string,
  code: string,
): ConfigValidationIssue {
  return { path, message, code };
}

/** Remove values written by older config editors for optional current fields. */
function removeLegacyEmptyStrings(config: Record<string, unknown>): void {
  const removeIfEmpty = (parent: Record<string, unknown>, key: string) => {
    if (parent[key] === "") delete parent[key];
  };
  const agent = isRecord(config.agent) ? config.agent : undefined;
  if (agent) {
    removeIfEmpty(agent, "persona");
    const router = isRecord(agent.model_router) ? agent.model_router : undefined;
    const lanes = router && isRecord(router.lanes) ? router.lanes : undefined;
    const defaultLane = lanes && isRecord(lanes.default) ? lanes.default : undefined;
    if (defaultLane) removeIfEmpty(defaultLane, "primary");
  }
  const heartbeat = isRecord(config.heartbeat) ? config.heartbeat : undefined;
  const proactive = heartbeat && isRecord(heartbeat.proactive) ? heartbeat.proactive : undefined;
  if (proactive) removeIfEmpty(proactive, "double_check_model");
  const webSearch = isRecord(config.web_search) ? config.web_search : undefined;
  if (webSearch) {
    removeIfEmpty(webSearch, "provider");
    removeIfEmpty(webSearch, "current_service");
  }
}

function normalizeLegacySecurity(config: Record<string, unknown>): void {
  const agent = isRecord(config.agent) ? config.agent : undefined;
  const security = agent && isRecord(agent.security) ? agent.security : undefined;
  if (security?.system_access === "operator") security.system_access = "full";
}

/**
 * The single restriction switch. `agent.security.restricted` decides every
 * permission setting below, so they cannot disagree with each other.
 */
export function applyRestrictionSwitch(config: Record<string, unknown>): void {
  const child = (parent: Record<string, unknown>, key: string) => {
    if (!isRecord(parent[key])) parent[key] = {};
    return parent[key] as Record<string, unknown>;
  };
  const existing = isRecord(config.agent) && isRecord(config.agent.security) ? config.agent.security : undefined;
  if (!existing) return;
  let restricted = existing.restricted;
  if (typeof restricted !== "boolean") {
    // Older configs: only an explicit unrestricted override needs translating.
    // An unacknowledged one is left alone so that validation still reports it.
    if (existing.bypass_restrictions !== true && existing.sandbox_mode !== false) return;
    if (existing.risk_acceptance !== true) return;
    restricted = false;
  }
  const open = restricted === false;
  Object.assign(existing, {
    restricted: !open,
    bypass_restrictions: false,
    sandbox_mode: true,
    system_access: open ? "full" : "workspace_only",
    risk_acceptance: open,
    audit_logging: true,
  });
  const tools = child(config, "tools");
  Object.assign(tools, {
    auto_approve_safe: true,
    auto_approve_all: open,
    require_confirm_destructive: !open,
    require_confirm_computer_use: !open,
  });
  Object.assign(child(tools, "exec"), { allow_remote: open, enable_deny_patterns: !open });
  Object.assign(child(child(config, "autonomy"), "tool_policy"), { auto_approve_all: open, allow_all_paths: open });
  // Lifting restrictions must also lift the separate computer-use gate. Restricted mode keeps the user's own choice.
  if (open) Object.assign(child(child(config, "autonomy"), "tool_policy"), { allow_computer_use: true, allow_browser: true });
  Object.assign(child(config, "files"), {
    execution_enabled: open,
    allow_inherit_environment: open,
    allow_sensitive_paths: open,
    allow_hidden_paths: open,
    allow_workspace_root_mutation: open,
  });
  const agents = child(config, "agents");
  child(agents, "defaults").restrict_to_workspace = !open;
  if (Array.isArray(agents.list)) {
    for (const entry of agents.list) {
      if (isRecord(entry) && "system_access" in entry) entry.system_access = open ? "full" : "workspace_only";
    }
  }
}

export function migrateRuntimeConfig(
  input: Record<string, unknown>,
): RuntimeConfig {
  const migrated = cloneRecord(input);
  migrated.schema_version = CURRENT_CONFIG_SCHEMA_VERSION;
  removeLegacyEmptyStrings(migrated);
  normalizeLegacySecurity(migrated);

  // `channel_list` is the canonical dashboard/runtime map. Merge legacy
  // `channels` underneath it so explicit modern settings win, then remove the
  // duplicate source to prevent divergent enabled/secrets values.
  const legacyChannels = isRecord(migrated.channels) ? migrated.channels : {};
  const canonicalChannels = isRecord(migrated.channel_list) ? migrated.channel_list : {};
  const mergeChannel = (legacy: unknown, canonical: unknown): Record<string, unknown> => {
    const oldEntry = isRecord(legacy) ? legacy : {};
    const newEntry = isRecord(canonical) ? canonical : {};
    const oldSettings = isRecord(oldEntry.settings) ? oldEntry.settings : {};
    const newSettings = isRecord(newEntry.settings) ? newEntry.settings : {};
    return { ...oldEntry, ...newEntry, settings: { ...oldSettings, ...newSettings } };
  };
  if (Object.keys(legacyChannels).length || Object.keys(canonicalChannels).length) {
    const migratedChannels: Record<string, unknown> = {};
    for (const name of new Set([...Object.keys(legacyChannels), ...Object.keys(canonicalChannels)])) {
      migratedChannels[name] = mergeChannel(legacyChannels[name], canonicalChannels[name]);
    }
    migrated.channel_list = migratedChannels;
  }
  // Even an empty legacy map should not survive normalization.
  delete migrated.channels;

  const agent = isRecord(migrated.agent) ? migrated.agent : {};
  for (const key of [
    "heartbeat",
    "autonomy",
    "self_improvement",
    "skill_governance",
    "concurrency",
  ]) {
    if (!migrated[key] && isRecord(agent[key])) {
      migrated[key] = agent[key];
    }
  }

  if (
    isRecord(migrated.heartbeat) &&
    migrated.heartbeat.interval_seconds == null &&
    typeof migrated.heartbeat.interval === "number"
  ) {
    migrated.heartbeat.interval_seconds = migrated.heartbeat.interval;
  }

  const agents = isRecord(migrated.agents) ? migrated.agents : {};
  const defaults = isRecord(agents.defaults) ? agents.defaults : {};
  if (typeof defaults.max_tokens === "number" && defaults.max_completion_tokens == null) {
    defaults.max_completion_tokens = defaults.max_tokens;
  }
  if (typeof defaults.max_completion_tokens === "number") {
    delete defaults.max_tokens;
    agents.defaults = defaults;
    migrated.agents = agents;
  }

  const rawEvolution = isRecord(migrated.evolution) ? migrated.evolution : {};
  const rawSelfImprovement = isRecord(migrated.self_improvement) ? migrated.self_improvement : {};
  const rawBehavior = isRecord(rawSelfImprovement.behavior_learning) ? rawSelfImprovement.behavior_learning : {};
  const canonicalEvolutionMode = ["observe", "draft", "apply"].includes(String(rawEvolution.mode))
    ? String(rawEvolution.mode)
    : (["observe", "draft", "apply"].includes(String(rawBehavior.mode)) ? String(rawBehavior.mode) : "observe");
  migrated.evolution = { ...rawEvolution, mode: canonicalEvolutionMode };
  migrated.self_improvement = {
    ...rawSelfImprovement,
    // An explicitly invalid behavior mode is kept as written so validation reports it instead of hiding it.
    behavior_learning: {
      ...rawBehavior,
      mode:
        rawBehavior.mode !== undefined && !["observe", "draft", "apply"].includes(String(rawBehavior.mode))
          ? rawBehavior.mode
          : canonicalEvolutionMode,
    },
  };
  if (Object.keys(agent).length > 0) {
    migrated.agent = agent;
  }

  applyRestrictionSwitch(migrated);
  return migrated as RuntimeConfig;
}

export function validateRuntimeConfig(
  input: Record<string, unknown>,
  options: RuntimeConfigValidationOptions = {},
): ConfigValidationResult {
  const errors: ConfigValidationIssue[] = [];
  // Validate malformed legacy entries before migration so normalizing the old
  // `channels` map cannot silently turn an invalid value into an empty object.
  if (isRecord(input.channels)) {
    for (const [name, value] of Object.entries(input.channels)) {
      if (!isRecord(value)) {
        errors.push(issue(`channels.${name}`, "Channel configuration must be an object.", "invalid_channel_config"));
      }
    }
  }
  const config = migrateRuntimeConfig(input);
  const parsed = RuntimeConfigSchema.safeParse(config);
  const warnings: ConfigValidationIssue[] = [];

  if (!parsed.success) {
    for (const item of parsed.error.issues) {
      errors.push(issue(item.path.join(".") || "$", item.message, item.code));
    }
  }

  const knownKeys = new Set([
    "schema_version",
    "agent",
    "self_improvement",
    "concurrency",
    "heartbeat",
    "autonomy",
    "skill_governance",
    "messaging",
    "agents",
    "session",
    "evolution",
    "tools",
    "models",
    "devices",
    "channels",
    "channel_list",
    "web_search",
    "speech_to_text",
  ]);
  for (const key of Object.keys(config)) {
    if (!knownKeys.has(key)) {
      warnings.push(
        issue(key, "Unknown top-level configuration key.", "unknown_key"),
      );
    }
  }

  const allowedChannelNames = new Set([
    ...SUPPORTED_CHANNEL_NAMES,
    ...(options.allowedChannelNames || []),
  ]);
  validateChannelMap("channels", config.channels, errors, allowedChannelNames);
  validateChannelMap(
    "channel_list",
    config.channel_list,
    errors,
    allowedChannelNames,
  );
  validateMcpServers(config, errors);
  validateMqttBrokerConfig(config, errors);
  validateWebSearchConfig(config, errors);
  validateSpeechToTextConfig(config, errors);
  validateProactiveSettings(config as Record<string, unknown>, warnings);
  return {
    valid: errors.length === 0,
    config: parsed.success ? parsed.data : config,
    errors,
    warnings,
  };
}

/**
 * Every `heartbeat.proactive.*` setting the autonomy supervisor reads, with the type it expects.
 * The supervisor reads these from raw config with `?? default`, and the schema is passthrough, so a typo such as
 * `foreground_yield_second: 5` or `double_check: "true"` used to be ignored without a word. Validation only warns,
 * so an existing config can never be rejected by this list.
 */
const PROACTIVE_SETTING_TYPES: Record<string, "boolean" | "number" | "string" | "object"> = {
  enabled: "boolean",
  llm_when_idle: "boolean",
  startup_decision: "boolean",
  conversation_initiation: "boolean",
  min_poll_seconds: "number",
  max_poll_seconds: "number",
  idle_backoff_multiplier: "number",
  decision_interval_seconds: "number",
  failure_threshold: "number",
  failure_backoff_base_seconds: "number",
  failure_backoff_max_seconds: "number",
  model_retry_seconds: "number",
  model_retry_max_retries: "number",
  retry_permanent_provider_errors: "boolean",
  foreground_hold_max_seconds: "number",
  foreground_yield_seconds: "number",
  thinking_level: "string",
  decision_max_seconds: "number",
  foreground_orphan_grace_seconds: "number",
  double_check: "boolean",
  double_check_model: "string",
  next_step_goals: "boolean",
  user_request_audit: "boolean",
  user_request_audit_passes: "number",
  user_request_reopen_max: "number",
  idle_after_seconds: "number",
  curiosity: "object",
  share_min_importance: "number",
  share_max_per_day: "number",
  share_min_gap_minutes: "number",
  observe_computer: "boolean",
  observation_timeout_ms: "number",
  quota_backoff_max_seconds: "number",
  idle_decision_max_seconds: "number",
  ambient_token_budget_per_hour: "number",
  ambient_thinking_level: "string",
  idle_after_minutes: "number",
};
const THINKING_LEVELS = new Set(["adaptive", "auto", "off", "low", "medium", "high"]);

function validateProactiveSettings(config: Record<string, unknown>, warnings: ConfigValidationIssue[]): void {
  const heartbeat = isRecord(config.heartbeat) ? config.heartbeat : undefined;
  const proactive = heartbeat && isRecord(heartbeat.proactive) ? heartbeat.proactive : undefined;
  if (!proactive) return;
  for (const [key, value] of Object.entries(proactive)) {
    const where = `heartbeat.proactive.${key}`;
    const expected = PROACTIVE_SETTING_TYPES[key];
    if (!expected) {
      warnings.push(issue(where, `"${key}" is not a recognized heartbeat.proactive setting and is ignored (typo?).`, "unknown_proactive_setting"));
      continue;
    }
    if (value === undefined || value === null) continue;
    const numeric = typeof value === "number" ? Number.isFinite(value) : typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value));
    if (expected === "boolean" && typeof value !== "boolean") {
      warnings.push(issue(where, `"${key}" must be true or false; ${JSON.stringify(value)} is treated as false.`, "invalid_proactive_setting"));
    } else if (expected === "number" && !numeric) {
      warnings.push(issue(where, `"${key}" must be a number; ${JSON.stringify(value)} falls back to the default.`, "invalid_proactive_setting"));
    } else if (expected === "string" && typeof value !== "string") {
      warnings.push(issue(where, `"${key}" must be text.`, "invalid_proactive_setting"));
    } else if (expected === "object" && !isRecord(value)) {
      warnings.push(issue(where, `"${key}" must be an object.`, "invalid_proactive_setting"));
    }
    if (key === "thinking_level" && typeof value === "string" && value.trim() !== "" && !THINKING_LEVELS.has(value.trim().toLowerCase())) {
      warnings.push(issue(where, `"thinking_level" must be one of adaptive, off, low, medium, high; got ${JSON.stringify(value)}.`, "invalid_proactive_setting"));
    }
  }
}

function validateChannelMap(
  pathPrefix: string,
  value: unknown,
  errors: ConfigValidationIssue[],
  allowedChannelNames: Set<string>,
): void {
  if (!isRecord(value)) return;
  for (const [name, channelConfig] of Object.entries(value)) {
    if (!allowedChannelNames.has(name)) {
      errors.push(
        issue(
          `${pathPrefix}.${name}`,
          `Unsupported channel name "${name}".`,
          "unsupported_channel",
        ),
      );
    }
    if (!isRecord(channelConfig)) {
      errors.push(
        issue(
          `${pathPrefix}.${name}`,
          "Channel configuration must be an object.",
          "invalid_channel_config",
        ),
      );
    }
  }
}

function validateMqttBrokerConfig(
  config: RuntimeConfig,
  errors: ConfigValidationIssue[],
): void {
  const channelMaps = [config.channels, config.channel_list];
  for (const channelMap of channelMaps) {
    if (!isRecord(channelMap)) continue;
    const rawChannel = channelMap.mqtt;
    if (!isRecord(rawChannel)) continue;
    const settings = isRecord(rawChannel.settings) ? rawChannel.settings : {};
    const broker = stringValue(settings.broker ?? rawChannel.broker);
    const enabled = rawChannel.enabled === true;
    if (!broker) {
      if (enabled) {
        errors.push(
          issue(
            "channels.mqtt.broker",
            "Enabled MQTT channels require a broker URL.",
            "missing_mqtt_broker",
          ),
        );
      }
      continue;
    }
    try {
      const parsed = new URL(broker);
      const allowedProtocol = new Set(["mqtt:", "mqtts:", "ssl:", "tcp:"]).has(
        parsed.protocol,
      );
      const validPort =
        !parsed.port ||
        (Number.isInteger(Number(parsed.port)) &&
          Number(parsed.port) >= 1 &&
          Number(parsed.port) <= 65_535);
      if (!allowedProtocol || !parsed.hostname || !validPort) {
        errors.push(
          issue(
            "channels.mqtt.broker",
            "MQTT broker must use mqtt://, mqtts://, ssl://, or tcp:// with a valid host and port.",
            "invalid_mqtt_broker",
          ),
        );
      }
    } catch {
      errors.push(
        issue(
          "channels.mqtt.broker",
          "MQTT broker must use mqtt://, mqtts://, ssl://, or tcp:// with a valid host and port.",
          "invalid_mqtt_broker",
        ),
      );
    }
  }
}

function validateMcpServers(
  config: RuntimeConfig,
  errors: ConfigValidationIssue[],
): void {
  const tools = isRecord(config.tools) ? config.tools : {};
  const mcp = isRecord(tools.mcp) ? tools.mcp : {};
  const discovery = isRecord(mcp.discovery) ? mcp.discovery : {};
  if (
    discovery.enabled === true &&
    discovery.use_bm25 === false &&
    discovery.use_regex === false
  ) {
    errors.push(
      issue(
        "tools.mcp.discovery",
        "MCP discovery requires at least one search method.",
        "mcp_discovery_without_search_method",
      ),
    );
  }

  const servers = isRecord(mcp.servers) ? mcp.servers : {};
  for (const [name, rawServer] of Object.entries(servers)) {
    if (!isRecord(rawServer)) {
      errors.push(
        issue(
          `tools.mcp.servers.${name}`,
          "MCP server definition must be an object.",
          "invalid_mcp_server",
        ),
      );
      continue;
    }
    const server = rawServer as Record<string, unknown>;
    const enabled = server.enabled !== false;
    const type = String(server.type || (server.url ? "sse" : "stdio"));
    if (enabled && type === "stdio" && !stringValue(server.command)) {
      errors.push(
        issue(
          `tools.mcp.servers.${name}.command`,
          "Enabled stdio MCP servers require a command.",
          "missing_mcp_command",
        ),
      );
    }
    if (enabled && type !== "stdio") {
      const url = stringValue(server.url);
      if (!url || !isHttpUrl(url)) {
        errors.push(
          issue(
            `tools.mcp.servers.${name}.url`,
            "Enabled HTTP/SSE MCP servers require a valid HTTP(S) URL.",
            "invalid_mcp_url",
          ),
        );
      } else if (urlHasCredentials(url)) {
        errors.push(
          issue(
            `tools.mcp.servers.${name}.url`,
            "MCP server URLs must not contain embedded credentials.",
            "mcp_server_url_userinfo",
          ),
        );
      }
    }
    const env = isRecord(server.env) ? server.env : {};
    for (const key of Object.keys(env)) {
      if (UNSAFE_MCP_ENV_KEYS.has(key.toUpperCase())) {
        errors.push(
          issue(
            `tools.mcp.servers.${name}.env.${key}`,
            "This environment variable is blocked for MCP server definitions.",
            "unsafe_mcp_env_key",
          ),
        );
      }
    }
  }
}

function validateWebSearchConfig(
  config: RuntimeConfig,
  errors: ConfigValidationIssue[],
): void {
  if (!isRecord(config.web_search)) return;
  const webSearch = config.web_search;
  for (const key of ["provider", "current_service"]) {
    const value = stringValue(webSearch[key]);
    if (value && !SUPPORTED_WEB_SEARCH_PROVIDERS.has(value)) {
      errors.push(
        issue(
          `web_search.${key}`,
          `Unsupported web search provider "${value}".`,
          "unsupported_web_search_provider",
        ),
      );
    }
  }

  const providers = Array.isArray(webSearch.providers)
    ? webSearch.providers
    : [];
  for (const [index, provider] of providers.entries()) {
    if (!isRecord(provider)) continue;
    const id = stringValue(provider.id);
    if (id && !SUPPORTED_WEB_SEARCH_PROVIDERS.has(id)) {
      errors.push(
        issue(
          `web_search.providers.${index}.id`,
          `Unsupported web search provider "${id}".`,
          "unsupported_web_search_provider",
        ),
      );
    }
  }

  const settings = isRecord(webSearch.settings) ? webSearch.settings : {};
  for (const providerId of Object.keys(settings)) {
    if (!SUPPORTED_WEB_SEARCH_PROVIDERS.has(providerId)) {
      errors.push(
        issue(
          `web_search.settings.${providerId}`,
          `Unsupported web search provider "${providerId}".`,
          "unsupported_web_search_provider",
        ),
      );
    }
  }
}

function validateSpeechToTextConfig(
  config: RuntimeConfig,
  errors: ConfigValidationIssue[],
): void {
  if (!isRecord(config.speech_to_text)) return;
  const speech = config.speech_to_text;
  if (speech.enabled !== true) return;
  const models = Array.isArray(speech.models) ? speech.models : [];
  const modelIds = new Set<string>();
  for (const [index, item] of models.entries()) {
    if (!isRecord(item)) continue;
    const id = stringValue(item.id);
    if (id && modelIds.has(id)) {
      errors.push(
        issue(
          `speech_to_text.models.${index}.id`,
          `Speech model id "${id}" is duplicated.`,
          "duplicate_speech_to_text_model_id",
        ),
      );
    }
    if (id) modelIds.add(id);
    const transport = stringValue(item.transport);
    const itemEndpoint = stringValue(item.endpoint);
    const itemExecutable = stringValue(item.executable);
    const itemModel = stringValue(item.model);
    if (
      transport === "endpoint" &&
      (!itemEndpoint || itemExecutable || itemModel)
    ) {
      errors.push(
        issue(
          `speech_to_text.models.${index}`,
          "Endpoint speech models require endpoint only.",
          "invalid_speech_to_text_model",
        ),
      );
    }
    if (
      transport === "cli" &&
      (!itemExecutable || !itemModel || itemEndpoint)
    ) {
      errors.push(
        issue(
          `speech_to_text.models.${index}`,
          "CLI speech models require executable and model paths only.",
          "invalid_speech_to_text_model",
        ),
      );
    }
    if (itemEndpoint && !isHttpUrl(itemEndpoint)) {
      errors.push(
        issue(
          `speech_to_text.models.${index}.endpoint`,
          "Speech-to-text endpoint must use http:// or https://.",
          "invalid_speech_to_text_endpoint",
        ),
      );
    }
  }
  const activeModelId = stringValue(speech.active_model_id);
  if (activeModelId && !modelIds.has(activeModelId)) {
    errors.push(
      issue(
        "speech_to_text.active_model_id",
        "The selected speech model does not exist.",
        "unknown_speech_to_text_model",
      ),
    );
  }
  const activeModel = models.find(
    (item) =>
      isRecord(item) && item.id === activeModelId && item.enabled !== false,
  );
  const endpoint = stringValue(activeModel?.endpoint ?? speech.endpoint);
  const executable = stringValue(activeModel?.executable ?? speech.executable);
  const model = stringValue(activeModel?.model ?? speech.model);
  if (!endpoint && !(executable && model)) {
    // The gateway downloads the default model on first Voice use.
    if (speech.auto_install === true) return;
    errors.push(
      issue(
        "speech_to_text",
        "Enabled speech-to-text requires an HTTP endpoint or both executable and model paths.",
        "missing_speech_to_text_runtime",
      ),
    );
    return;
  }
  if (endpoint && !isHttpUrl(endpoint)) {
    errors.push(
      issue(
        "speech_to_text.endpoint",
        "Speech-to-text endpoint must use http:// or https://.",
        "invalid_speech_to_text_endpoint",
      ),
    );
  }
  if (endpoint && (executable || model)) {
    errors.push(
      issue(
        "speech_to_text",
        "Configure either endpoint or executable+model, not both.",
        "ambiguous_speech_to_text_runtime",
      ),
    );
  }
}
function stringValue(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function isHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function urlHasCredentials(value: string): boolean {
  try {
    const parsed = new URL(value);
    return Boolean(parsed.username || parsed.password);
  } catch {
    return false;
  }
}

export function assertRuntimeConfig(
  input: Record<string, unknown>,
): RuntimeConfig {
  const result = validateRuntimeConfig(input);
  if (!result.valid) {
    throw new Error(
      `Invalid runtime config: ${result.errors
        .map((item) => `${item.path}: ${item.message}`)
        .join("; ")}`,
    );
  }
  return result.config;
}
