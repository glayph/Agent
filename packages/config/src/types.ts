export interface ToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
  /** Provider-specific metadata such as Gemini thought signatures. */
  extra_content?: Record<string, unknown>;
}

export interface VoiceMessageMetadata {
  source: "microphone" | "upload" | "channel";
  provider: "whisper.cpp" | "cloud";
  language: string;
  transcript: string;
  duration_ms?: number;
  latency_ms?: number;
  transport?: "endpoint" | "cli" | "cloud";
  channel?: string;
  model?: string;
}

export interface ChatAttachment {
  type: "image" | "audio" | "video" | "file";
  url: string;
  filename?: string;
  content_type?: string;
}

export interface ChatMessage {
  /** Stable identifier used by persisted session history mutations. */
  id?: string;
  /** ISO creation timestamp for persisted session history. */
  created_at?: string;
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  image_urls?: string[];
  attachments?: ChatAttachment[];
  voice?: VoiceMessageMetadata;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
  name?: string;
  /** True when this assistant message is an error/failure notice rather than
   * a real answer (missing credential, timeout, budget exhausted, etc.).
   * Error turns are excluded from session message counts and from the
   * context sent back to the model on later turns. */
  is_error?: boolean;
}

export interface ContextUsage {
  used_tokens: number;
  total_tokens: number;
  compress_at_tokens: number;
  used_percent: number;
}

export type StreamEvent =
  | {
      type: "stream_chunk";
      content: string;
      model_name?: string;
      context_usage?: ContextUsage;
    }
  | {
      type: "stream_done";
      usage: { tokens: number };
      agent_loop_id: number;
      model_name?: string;
      context_usage?: ContextUsage;
    }
  | { type: "tool_call"; tool: string; input: unknown }
  | { type: "tool_result"; tool: string; output: string; blocked?: boolean }
  | {
      type: "tool_execution_plan";
      total: number;
      levels: number;
      parallelizable: boolean;
    }
  | {
      type: "tool_concurrency_metrics";
      stats: Record<string, unknown>;
      locks: Record<string, unknown>;
    }
  | { type: "error"; content: string };

export interface AgentConfig {
  agent: {
    name: string;
    project: string;
    persona: string;
    identity?: { path?: string };
    language: string;
    timezone: string;
    verify_actions?: boolean;
    verification_scope?: "all" | "risky";
    pre_action_updates?: boolean;
    /** Independently check the active owner intent twice before every non-discovery tool action. */
    pre_action_double_check?: boolean;
    memory: {
      short_term_limit: number;
      long_term_enabled: boolean;
      auto_summarize: boolean;
      message_retention_days: number | null;
      vector_search_threshold: number;
      consolidation_batch_size?: number;
      consolidation_debounce_ms?: number;
      max_context_memories?: number;
      max_context_facts?: number;
      max_context_chars?: number;
      prune_low_value_facts?: boolean;
      fact_prune_threshold?: number;
      fact_prune_min_age_days?: number;
    };
    heartbeat: {
      enabled: boolean;
      interval_seconds: number;
      assessments: {
        system_state: boolean;
        scheduled_tasks: boolean;
        memory_consolidation: boolean;
      };
      resource_limits: {
        max_idle_minutes: number;
      };
    };
    evolution?: {
      enabled?: boolean;
      mode: "observe" | "draft" | "apply";
      min_task_count?: number;
      min_success_ratio?: number;
      cold_path_trigger?: string;
      cold_path_times?: string[];
      state_dir?: string | null;
    };
    self_improvement: {
      enabled: boolean;
      reflection_interval_minutes: number;
      optimization_interval_minutes: number;
      prompt_tuning_interval_minutes: number;
      max_reflections_per_day: number;
      auto_apply_optimizations?: boolean;
      guardrails: { enabled: boolean; max_prompt_drift_percent: number };
      behavior_learning?: {
        enabled: boolean;
        mode: "observe" | "draft" | "apply";
        exploration_rate: number;
        min_samples: number;
        max_draft_notes: number;
      };
    };
    skill_governance: {
      enabled: boolean;
      demand_analysis_interval_minutes: number;
      auto_prune_interval_minutes: number;
      validator: {
        check_syntax: boolean;
        check_dangerous_patterns: boolean;
        test_execution: boolean;
      };
    };
  };
}

export interface ToolDefinition {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface LLMChoiceMessage {
  role?: string;
  content?: string | null;
  tool_calls?: ToolCall[];
  /** Provider-native assistant metadata that must round-trip unchanged. */
  extra_content?: Record<string, unknown>;
}

export interface LLMChoice {
  message?: LLMChoiceMessage;
  finish_reason?: string;
}

export interface LLMUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
}

export interface LLMResponse {
  choices?: LLMChoice[];
  usage?: LLMUsage;
}
