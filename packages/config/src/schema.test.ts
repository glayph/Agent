import {
  CURRENT_CONFIG_SCHEMA_VERSION,
  migrateRuntimeConfig,
  validateRuntimeConfig,
} from "./schema.js";

describe("runtime config schema", () => {
  it("migrates legacy nested sections into the canonical runtime shape", () => {
    const migrated = migrateRuntimeConfig({
      agent: {
        name: "Owl",
        heartbeat: { enabled: true, interval: 30 },
      },
      agents: { defaults: { max_tokens: 4096 } },
    });

    expect(migrated.schema_version).toBe(CURRENT_CONFIG_SCHEMA_VERSION);
    expect(migrated.heartbeat).toEqual({
      enabled: true,
      interval: 30,
      interval_seconds: 30,
    });
    expect((migrated.agents as any)?.defaults?.max_completion_tokens).toBe(4096);
    expect((migrated.agents as any)?.defaults?.max_tokens).toBeUndefined();
    expect(migrated.agent?.max_tokens_per_cycle).toBeUndefined();
  });


  it("merges legacy channels into canonical channel_list and removes the duplicate map", () => {
    const migrated = migrateRuntimeConfig({
      channels: { telegram: { enabled: true, settings: { token: "legacy-token", parse_mode: "HTML" } } },
      channel_list: { telegram: { enabled: false, settings: { token: "••••••••", parse_mode: "Markdown" } }, discord: { enabled: true } },
    }) as Record<string, any>;
    expect(migrated.channels).toBeUndefined();
    expect(migrated.channel_list.telegram).toMatchObject({
      enabled: false,
      settings: { token: "••••••••", parse_mode: "Markdown" },
    });
    expect(migrated.channel_list.discord.enabled).toBe(true);
  });

  it("uses evolution.mode as the canonical evolution behavior mode", () => {
    const migrated = migrateRuntimeConfig({
      self_improvement: {
        behavior_learning: { mode: "draft" },
      },
    });

    expect((migrated.evolution as any)?.mode).toBe("draft");
    expect((migrated.self_improvement as any)?.behavior_learning?.mode).toBe("draft");

    const canonical = migrateRuntimeConfig({
      evolution: { mode: "observe" },
      self_improvement: {
        behavior_learning: { mode: "apply" },
      },
    });
    expect((canonical.evolution as any)?.mode).toBe("observe");
    expect((canonical.self_improvement as any)?.behavior_learning?.mode).toBe("observe");
  });

  it("returns field-level errors for invalid values", () => {
    const result = validateRuntimeConfig({
      concurrency: {
        maxConcurrentTasks: 0,
        maxParallelToolCalls: 0,
        toolLockTimeoutMs: -1,
      },
      channels: { telegram: "bad" },
    });

    expect(result.valid).toBe(false);
    expect(result.errors.map((item) => item.path)).toEqual(
      expect.arrayContaining([
        "concurrency.maxConcurrentTasks",
        "concurrency.maxParallelToolCalls",
        "concurrency.toolLockTimeoutMs",
        "channels.telegram",
      ]),
    );
  });

  it("keeps unknown top-level keys as warnings for backward compatibility", () => {
    const result = validateRuntimeConfig({
      agent: { name: "Owl" },
      plugin_runtime: { enabled: true },
    });

    expect(result.valid).toBe(true);
    expect(result.warnings).toContainEqual(
      expect.objectContaining({ path: "plugin_runtime", code: "unknown_key" }),
    );
  });

  it("accepts disabled speech-to-text defaults and a valid Whisper.cpp endpoint", () => {
    const disabled = validateRuntimeConfig({
      speech_to_text: { enabled: false },
    });
    expect(disabled.valid).toBe(true);
    expect(disabled.config.speech_to_text).toMatchObject({
      enabled: false,
      provider: "whisper.cpp",
      language: "auto",
      max_audio_seconds: 300,
      max_file_mb: 25,
      timeout_ms: 120000,
      concurrency: 1,
      retain_audio: false,
    });

    const endpoint = validateRuntimeConfig({
      speech_to_text: {
        enabled: true,
        endpoint: "http://127.0.0.1:8080",
        max_audio_seconds: 120,
        max_file_mb: 10,
        timeout_ms: 60000,
        concurrency: 2,
      },
    });
    expect(endpoint.valid).toBe(true);
    expect(endpoint.errors).toEqual([]);
  });

  it("accepts multiple speech models with an active selection", () => {
    const result = validateRuntimeConfig({
      speech_to_text: {
        enabled: true,
        active_model_id: "base-cli",
        models: [
          {
            id: "base-cli",
            name: "Whisper Base CLI",
            transport: "cli",
            executable: "/opt/whisper-cli",
            model: "/models/ggml-base.bin",
          },
          {
            id: "server-small",
            name: "Whisper Server Small",
            transport: "endpoint",
            endpoint: "http://127.0.0.1:8080",
          },
        ],
      },
    });
    expect(result.valid).toBe(true);
    expect(result.errors).toEqual([]);
    expect(result.config.speech_to_text?.active_model_id).toBe("base-cli");
    expect(result.config.speech_to_text?.models).toHaveLength(2);
  });

  it("rejects invalid or duplicate speech model records", () => {
    const result = validateRuntimeConfig({
      speech_to_text: {
        enabled: true,
        active_model_id: "duplicate",
        models: [
          {
            id: "duplicate",
            name: "One",
            transport: "endpoint",
            endpoint: "http://127.0.0.1:8080",
          },
          {
            id: "duplicate",
            name: "Two",
            transport: "cli",
            executable: "/opt/whisper-cli",
          },
        ],
      },
    });
    expect(result.valid).toBe(false);
    expect(result.errors.map((item) => item.code)).toEqual(
      expect.arrayContaining([
        "duplicate_speech_to_text_model_id",
        "invalid_speech_to_text_model",
      ]),
    );
  });

  it("allows enabled speech-to-text without a runtime when auto_install is on", () => {
    const result = validateRuntimeConfig({
      speech_to_text: { enabled: true, auto_install: true, models: [] },
    });
    expect(
      result.errors.map((item) => item.code),
    ).not.toContain("missing_speech_to_text_runtime");
  });

  it("rejects unsafe or incomplete speech-to-text configuration", () => {
    const missingRuntime = validateRuntimeConfig({
      speech_to_text: { enabled: true },
    });
    expect(missingRuntime.valid).toBe(false);
    expect(missingRuntime.errors).toContainEqual(
      expect.objectContaining({
        path: "speech_to_text",
        code: "missing_speech_to_text_runtime",
      }),
    );

    const invalidBounds = validateRuntimeConfig({
      speech_to_text: {
        enabled: false,
        provider: "other",
        max_audio_seconds: 0,
        max_file_mb: 51,
        timeout_ms: 500,
        concurrency: 0,
      },
    });
    expect(invalidBounds.valid).toBe(false);
    expect(invalidBounds.errors.map((item) => item.path)).toEqual(
      expect.arrayContaining([
        "speech_to_text.provider",
        "speech_to_text.max_audio_seconds",
        "speech_to_text.max_file_mb",
        "speech_to_text.timeout_ms",
        "speech_to_text.concurrency",
      ]),
    );
  });

  it("accepts resource-aware agent runtime settings", () => {
    const result = validateRuntimeConfig({
      agent: {
        name: "Owl",
        resource: {
          mode: "balanced",
          message_history_limit: 12,
          max_context_chars: 60000,
          system_index_limit: 6,
          system_index_cache_ttl_ms: 15000,
          tool_warmup_enabled: true,
          quality_retry_limit: 1,
        },
      },
    });

    expect(result.valid).toBe(true);
    expect(result.errors).toEqual([]);
  });

  it("accepts behavior learning self-improvement config with defaults", () => {
    const result = validateRuntimeConfig({
      self_improvement: {
        enabled: true,
        behavior_learning: {
          enabled: true,
          mode: "observe",
          exploration_rate: 0.2,
          min_samples: 5,
          max_draft_notes: 2,
        },
      },
    });

    expect(result.valid).toBe(true);
    expect(result.errors).toEqual([]);
    expect(result.config.self_improvement?.behavior_learning).toEqual({
      enabled: true,
      mode: "observe",
      exploration_rate: 0.2,
      min_samples: 5,
      max_draft_notes: 2,
    });

    const defaulted = validateRuntimeConfig({
      self_improvement: { enabled: true },
    });

    expect(defaulted.valid).toBe(true);
    expect(defaulted.config.self_improvement?.behavior_learning).toEqual({
      enabled: true,
      mode: "observe", // follows the canonical evolution.mode default
      exploration_rate: 0.1,
      min_samples: 3,
      max_draft_notes: 3,
    });
  });

  it("rejects invalid behavior learning mode, rate, and sample values", () => {
    const result = validateRuntimeConfig({
      self_improvement: {
        behavior_learning: {
          mode: "train",
          exploration_rate: 1.2,
          min_samples: 0,
          max_draft_notes: -1,
        },
      },
    });

    expect(result.valid).toBe(false);
    expect(result.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: "self_improvement.behavior_learning.mode",
        }),
        expect.objectContaining({
          path: "self_improvement.behavior_learning.exploration_rate",
        }),
        expect.objectContaining({
          path: "self_improvement.behavior_learning.min_samples",
        }),
        expect.objectContaining({
          path: "self_improvement.behavior_learning.max_draft_notes",
        }),
      ]),
    );
  });

  it("accepts supported channel, MCP, and web-search settings", () => {
    const result = validateRuntimeConfig({
      channels: {
        telegram: { enabled: false },
        feishu: { enabled: true, settings: { app_id: "cli_test" } },
        dingtalk: { enabled: true, settings: { webhook_url: "secret-ref" } },
        qq: { enabled: false, settings: { bot_id: "123456" } },
        mqtt: { enabled: true, settings: { broker: "mqtt://127.0.0.1" } },
      },
      tools: {
        mcp: {
          enabled: true,
          discovery: { enabled: true, use_bm25: true, use_regex: false },
          servers: {
            local: {
              enabled: true,
              type: "stdio",
              command: "node",
              args: ["server.js"],
              env: { API_MODE: "local" },
            },
            remote: {
              enabled: true,
              type: "sse",
              url: "https://mcp.example.com/sse",
              headers: { Authorization: { secret_ref: "mcp.remote.token" } },
            },
          },
        },
      },
      web_search: {
        provider: "brave",
        providers: [{ id: "brave", configured: true }],
        settings: { brave: { enabled: true, api_key_set: true } },
      },
    });

    expect(result.valid).toBe(true);
    expect(result.errors).toEqual([]);
  });

  it("rejects unsupported channel names", () => {
    const result = validateRuntimeConfig({
      channels: { madeup: { enabled: true } },
    });

    expect(result.valid).toBe(false);
    expect(result.errors).toContainEqual(
      expect.objectContaining({
        path: "channel_list.madeup", // legacy `channels` is merged into the canonical `channel_list`
        code: "unsupported_channel",
      }),
    );
  });

  it("rejects unsafe MCP server definitions", () => {
    const result = validateRuntimeConfig({
      tools: {
        mcp: {
          enabled: true,
          discovery: { enabled: true, use_bm25: false, use_regex: false },
          servers: {
            missingCommand: { enabled: true, type: "stdio" },
            unsafeEnv: {
              enabled: true,
              type: "stdio",
              command: "node",
              env: { NODE_OPTIONS: "--require ./hook.js" },
            },
            remoteCredentials: {
              enabled: true,
              type: "http",
              url: "https://token@example.com/mcp",
            },
          },
        },
      },
    });

    expect(result.valid).toBe(false);
    expect(result.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: "tools.mcp.discovery",
          code: "mcp_discovery_without_search_method",
        }),
        expect.objectContaining({
          path: "tools.mcp.servers.missingCommand.command",
          code: "missing_mcp_command",
        }),
        expect.objectContaining({
          path: "tools.mcp.servers.unsafeEnv.env.NODE_OPTIONS",
          code: "unsafe_mcp_env_key",
        }),
        expect.objectContaining({
          path: "tools.mcp.servers.remoteCredentials.url",
          code: "mcp_server_url_userinfo",
        }),
      ]),
    );
  });

  it("rejects invalid web-search optimization bounds", () => {
    const result = validateRuntimeConfig({
      web_search: {
        optimization: {
          cache_ttl_ms: -1,
          snippet_chars: 50,
        },
      },
    });

    expect(result.valid).toBe(false);
    expect(result.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: "web_search.optimization.cache_ttl_ms",
        }),
        expect.objectContaining({
          path: "web_search.optimization.snippet_chars",
        }),
      ]),
    );
  });

  it("rejects unsupported web-search providers", () => {
    const result = validateRuntimeConfig({
      web_search: {
        provider: "madeup",
        providers: [{ id: "unknown" }],
        settings: { custom: { enabled: true } },
      },
    });

    expect(result.valid).toBe(false);
    expect(result.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: "web_search.provider",
          code: "unsupported_web_search_provider",
        }),
        expect.objectContaining({
          path: "web_search.providers.0.id",
          code: "unsupported_web_search_provider",
        }),
        expect.objectContaining({
          path: "web_search.settings.custom",
          code: "unsupported_web_search_provider",
        }),
      ]),
    );
  });

  it("accepts agent.model_router without validating nested lanes (router parses them)", () => {
    const result = validateRuntimeConfig({
      agent: {
        model_router: {
          enabled: true,
          max_attempts: "not-a-number",
          lanes: {
            default: { primary: "a/one", fallbacks: ["b/two"] },
            broken: 42,
          },
          roles: { forge: "subagent" },
          credential_profiles: { gemini: ["GEMINI_API_KEY_2"] },
        },
      },
    });
    expect(result.valid).toBe(true);
    expect(result.config.agent?.model_router).toMatchObject({
      lanes: { default: { primary: "a/one" } },
      roles: { forge: "subagent" },
    });
  });

  it("a non-mapping model_router is ignored instead of rejecting the config", () => {
    const result = validateRuntimeConfig({ agent: { name: "Owl", model_router: "oops" } });
    expect(result.valid).toBe(true);
    expect(result.config.agent?.model_router).toBeUndefined();
  });

  it("accepts agent.self_check and rejects out-of-range values", () => {
    expect(validateRuntimeConfig({ agent: { self_check: { enabled: false, max_revisions: 2, min_tool_calls: 3 } } }).valid).toBe(true);
    const bad = validateRuntimeConfig({ agent: { self_check: { max_revisions: 9 } } });
    expect(bad.valid).toBe(false);
    expect(bad.errors).toContainEqual(expect.objectContaining({ path: "agent.self_check.max_revisions" }));
  });

  it("accepts a boolean agent.verify_actions setting", () => {
    expect(validateRuntimeConfig({ agent: { verify_actions: true } }).valid).toBe(true);
    const invalid = validateRuntimeConfig({ agent: { verify_actions: "yes" } });
    expect(invalid.valid).toBe(false);
    expect(invalid.errors).toContainEqual(expect.objectContaining({ path: "agent.verify_actions" }));
  });

  it("accepts a boolean agent.pre_action_double_check setting", () => {
    expect(validateRuntimeConfig({ agent: { pre_action_double_check: true } }).valid).toBe(true);
    expect(validateRuntimeConfig({ agent: { pre_action_double_check: false } }).valid).toBe(true);
    const invalid = validateRuntimeConfig({ agent: { pre_action_double_check: "sometimes" } });
    expect(invalid.valid).toBe(false);
    expect(invalid.errors).toContainEqual(expect.objectContaining({ path: "agent.pre_action_double_check" }));
  });

  it("accepts agent.verification_scope and agent.pre_action_updates", () => {
    expect(validateRuntimeConfig({ agent: { verification_scope: "risky", pre_action_updates: false } }).valid).toBe(true);
    expect(validateRuntimeConfig({ agent: { verification_scope: "sometimes" } }).valid).toBe(false);
  });

  it("accepts agent.dynamic_budget and rejects out-of-range values", () => {
    expect(validateRuntimeConfig({ agent: { dynamic_budget: { enabled: true, extension_turns: 8, max_extensions: 3 } } }).valid).toBe(true);
    expect(validateRuntimeConfig({ agent: { dynamic_budget: { max_extensions: 50 } } }).valid).toBe(false);
  });
  it("requires risk acceptance, audit logging, and a note for unrestricted security overrides", () => {
    const missingAcknowledgement = validateRuntimeConfig({ agent: { security: { bypass_restrictions: true, sandbox_mode: false } } });
    expect(missingAcknowledgement.valid).toBe(false);
    expect(missingAcknowledgement.errors.map((item) => item.path)).toEqual(expect.arrayContaining([
      "agent.security.risk_acceptance", "agent.security.audit_logging", "agent.security.approval_note",
    ]));

    const acknowledged = validateRuntimeConfig({ agent: { security: {
      bypass_restrictions: true, sandbox_mode: false, risk_acceptance: true, audit_logging: true,
      approval_note: "Owner accepts unrestricted mode for personal Miki deployment.",
    } } });
    expect(acknowledged.valid).toBe(true);
  });

  it("validates runtime approval-escalation settings", () => {
    expect(validateRuntimeConfig({ tools: {
      auto_approve_safe: true, auto_approve_all: true, require_confirm_destructive: true, require_confirm_computer_use: false,
    } }).valid).toBe(true);
    expect(validateRuntimeConfig({ tools: { require_confirm_destructive: "yes" } }).valid).toBe(false);
  });

});
