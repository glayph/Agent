# Miki source audit and remediation report

Snapshot: `Miki - Autonomous Ai Agent .zip` extracted on 2026-11-27. Package: `miki@1.3.15`.

## Executive summary

The supplied audit contains several valid findings, several intentional design choices, and several over-broad claims. This report distinguishes them rather than treating the previous notes as ground truth.

Implemented in the first and second source passes:

- Plugin contract execution, file execution and skill script execution are disabled by default. Wildcard permissions, undeclared permissions, network, secrets, shell, filesystem writes and unsafe host execution are not granted by the shipped defaults.
- The old Linux `unshare` launcher is no longer described or treated as an OS sandbox: it did not isolate the filesystem root. Until a rootfs-backed cross-platform sandbox exists, executable plugin contracts requiring isolation are blocked unless the owner explicitly opts into unsafe host execution. Script tool descriptions now disclose that file/skill scripts run as host processes without OS isolation.
- Agent defaults deny bypass restrictions, automatic approval of all actions, unrestricted paths, sensitive/hidden-path access, workspace-root mutation, environment inheritance, terminal execution and remote terminal use. Destructive terminal tools request approval; read-only `terminal_status` remains automatic.
- Plugin child processes receive canonical `MIKI_*` metadata plus legacy aliases, while the child environment remains allowlisted instead of inheriting all of `process.env`.
- Gateway browser-originated `/api` requests are checked against the exact request origin. Model probe/fetch routes do not forward a stored/environment API key to a caller-selected different origin unless the request supplies its own API key.
- Core provider, local-model and Gateway provider requests use a shared DNS-resolved/pinned transport. It rejects reserved, link-local and metadata destinations, disallows redirects, enforces HTTPS for remote providers, returns streaming response bodies incrementally and limits response size.
- Session tokens are hashed at rest, legacy session rows migrate transactionally, the default session lifetime is 24 hours with sliding renewal, and non-expiring sessions require explicit owner configuration.
- A local-primary model route requires both persisted owner opt-in (`agent.model_router.allow_cloud_fallback: true`) and explicit per-message consent in the chat composer. Engine retries and provider/model/credential fallback share a per-run recovery ceiling (default 10); candidate routes are separately capped at 4 total by default / 8 maximum. Durable replay and autonomy budgets remain distinct bounded/owner-configured layers.
- Foreground tool iteration, wall-time and inactivity limits now use config-aware finite defaults. Local LLM first-token prefill uses a 30-minute default absolute hard cap, adapts to measured prefill speed up to 60 minutes, and does not let SSE heartbeat comments reset the deadline. Inter-token idle default is 60 seconds.

These changes cover several high-priority controls, not the entire repository remediation. All remaining/deferred work and verification blockers are explicitly listed below.

## Baseline and environment

- Compared with the original extracted source: 59 existing files modified, 12 files added, and no original files deleted (3,119 original / 3,131 current files, excluding build/dependency output).

- Root package requires Node `>=22.19.0`; available runtime was Node `v22.16.0`, below the declared engine requirement.
- `npm run test:architecture-layout`: **PASS**.
- `npm run test:native`: **BLOCKED**, because `better-sqlite3` was not installed.
- `npm run test:skills`: **BLOCKED**, because the package build output `packages/core/dist/...` does not exist; the build could not be run with the incomplete dependencies/runtime.
- `npm ci --ignore-scripts --no-audit --no-fund`: timed out. The resulting `node_modules` was incomplete (no Jest, Vitest or better-sqlite3 executables/packages), so full Jest/Vitest/build verification could not run.
- Changed-file TypeScript transpile/syntax check: **PASS** (62 recently modified TS/TSX files).
- Strict standalone TypeScript check: **PASS** for `safe-fetch.ts`, `provider-timeouts.ts`, `session-token.ts` and `provider-credential-origin.ts`.
- Focused runtime assertions: **PASS** for provider URL/IP policy, DNS-pinned local HTTP, streaming response, redirect non-following, response-size cap, provider-attempt clamping, local-cloud opt-in defaults, permanent-retry defaults and terminal approval metadata. A separate YAML-backed audit ran **17 safe-default assertions: PASS**.
- `scripts/settings-runtime-contract.test.mjs`: **PASS**. `npm run test:architecture-layout`: **PASS**. `npm run test:cookie`: **PASS** (2/2); `npm run test:model-manager`: **PASS** (13/13). YAML parsing and safe-default assertions: **PASS** (PyYAML).
- Manual streaming regression harness: **PASS**. Both the OpenAI-compatible adapter and fetch client accept comment heartbeats during slow prefill, while the fetch client's absolute first-token deadline expires despite repeated heartbeats. The harness exposed and led to a fix for loss of the underlying retryable stream error in `llm-client.ts`.
- `npm run build` was attempted again in this pass: architecture-layout passed, then the build stopped at `test:native` because `better-sqlite3` was missing; no clean full build was produced.

## Repository measurements

- `packages/gateway/src/index.ts`: 3,477 lines in the supplied original snapshot; 3,536 lines in the current working tree. The original file has 83 direct `app.get/post/put/patch/delete` declarations and 12 `CREATE TABLE` occurrences. The earlier estimate of 95 routes and 46 table declarations does not match this file/scope.
- `packages/gateway/src/agent/agent-runtime.ts`: 3,411 lines in the supplied original snapshot; 3,431 lines in the current working tree. The earlier 2,850-line estimate does not match this snapshot.
- `packages/core/src/plugins/plugin-contract-runtime.ts`: 1,123 lines in the original snapshot; 1,119 in the current working tree.
- `packages/core/src/plugins/plugin-marketplace-readiness.ts`: 751 lines.
- Skills catalog: 41 `SKILL.md` files; about 1.67 MB total, with about 331 KB of SKILL.md instruction text and about 1.34 MB of non-SKILL.md templates/assets (measured in the original snapshot).

## Claim-by-claim verdicts

Status vocabulary: `CONFIRMED`, `PARTIAL`, `FALSE`, `CONTEXT-DEPENDENT`, `NOT FOUND`.

### Provider (P1–P10)

| ID | Verdict | Evidence / impact | Outcome |
|---|---|---|---|
| P1 | PARTIAL | `packages/core/src/plugins/providers/registry.ts:85` ignores the provider argument and returns the registered OpenAI-compatible adapter. In this snapshot only that generic adapter is registered in this registry; the ignored argument is a future extensibility/design smell, not currently proven misrouting. | Deferred. Preserve until provider-specific adapter registration is clarified. |
| P2 | CONFIRMED | `openai-compatible-adapter.ts` and `llm-client.ts` both implement provider HTTP behavior; `contracts.ts:1-5` imports OpenAI SDK message types despite the provider-neutral contract goal. | Deferred pending parity inventory for stream/tool-call/error semantics. |
| P3 | CONFIRMED | `packages/core/src/plugins/providers/sdk/registry.ts`: the old completion path called `plugin.catalog()` for every completion. | Fixed in fourth pass: catalog metadata is cached for a bounded 30-second default TTL (configurable up to 300 seconds), with invalidation on unregister/shutdown. Cache behavior Jest tests added but not run; a separate `ts-node` runtime harness passed the caching path. |
| P4 | PARTIAL | Catalog, manifest UI default and caller override existed as separate sources. | Fixed precedence in fourth pass: explicit request override > non-empty catalog `baseUrl` > manifest `ui.defaultApiBase`; regression test added but not run; manual runtime harness verified the precedence path. |
| P5 | FALSE (as a bug claim) | `registry.ts:104-129` intentionally returns available for remote providers; comments explicitly define this as a lightweight resolution probe, with credential validation deferred to actual completion. | No change. Health/credential semantics should remain separately named. |
| P6 | PARTIAL | Previous registry resolved overlapping prefixes in registration order. | Fixed in fourth pass: exact model IDs take precedence; otherwise the longest matching model prefix wins, and equal-length cross-provider ambiguity returns no match. Regression tests added but not run; manual runtime harness verified longest-prefix selection. |
| P7 | CONFIRMED | `sdk/registry.ts:83` contains fallback version `1.3.15`. | Deferred; package metadata/runtime packaging source needs one canonical version loader. |
| P8 | CONFIRMED (behavior), CONTEXT-DEPENDENT (bug) | `sdk/registry.ts:198-220` intentionally exposes external provider plugins as `metadata_only`, with an explicit reason that direct in-process loading is disabled pending bounded execution. | No unsafe enablement. Keep metadata-only until a security-reviewed executor exists. |
| P9 | CONFIRMED | `model-router.ts` previously returned `maxAttempts: Infinity`, and `buildModelFallbacks()` did not truncate explicit route lists. | Fixed: finite routed-model/credential/catalog candidate cap, default 4 including primary, maximum 8. Same-model transient retries and provider/model/credential route switches now consume the same Engine per-run recovery counter (default 10); replay and durable autonomy still use distinct scopes. |
| P10 | PARTIAL; broad audit claim FALSE | `retry-policy.ts` has finite per-turn/per-run retry ceilings. `retryPermanentFailures` specifically controls 401/403 and 402/quota waits; it does not make 400/404 retryable under the provider classifier. | Fixed default: permanent credential/billing retries disabled; autonomous mode needs explicit `retry_permanent_provider_errors: true`. |

### Gateway and Agent Runtime (G1–G11)

| ID | Verdict | Evidence / impact | Outcome |
|---|---|---|---|
| G1 | CONFIRMED (large modules); FALSE (quoted counts) | `index.ts` is 3,477 lines / 83 direct route declarations / 12 table declarations. `agent-runtime.ts` is over 3,400 lines. | Deferred; route-by-route extraction requires full integration test baseline. |
| G2 | CONFIRMED | Gateway had a separate raw provider completion path with a fixed 30-second timeout and required tool choice. | PARTIALLY FIXED: Gateway completion now uses the shared DNS-pinned `safeProviderFetch` transport and local hard timeout is 30 minutes. It remains a separate completion client with distinct request/stream semantics; full provider-client consolidation is deferred. |
| G3 | PARTIAL | Engine retry, route fallback, credential profile fallback, replay and durable autonomy recovery are separate mechanisms. | Improved in fourth pass: one engine per-run recovery ceiling now counts same-model retries and model/provider/credential route switches; durable replay is separately capped at 6 attempts / 30 days; bounded autonomy uses finite per-invocation resource ceilings plus queue/scheduled/goal retry caps when `unlimited_budgets: false`. They are not yet one cross-subsystem durable attempt ledger. |
| G4 | CONFIRMED | The original runtime resolver ignored configured max iterations, wall-time and inactivity values. | FIXED for foreground runtime: config/env values are now read, clamped and given finite defaults (100 iterations, 30-minute wall time, 15-minute inactivity). Background inactivity remains explicitly disable-able with `0`. Separate durable autonomy goal lifetime/retry policy is intentionally persistent and remains unbounded by default; see residual risk below. |
| G5 | PARTIAL | `agent-runtime.ts` previously auto-selected configured cloud models for local primaries. | Improved in fourth pass: cloud candidates require both owner setting `allow_cloud_fallback: true` and a default-off, visible per-message consent checkbox. Consent is accepted only on new message frames and is not carried by retry frames. UI/Gateway regression test source is added but not run. |
| G6 | PARTIAL | Runtime model choice spans SQLite model rows, agent config router lanes/roles and legacy fallback config. A complete precedence/migration map was not completed. | Deferred. |
| G7 | CONFIRMED | `index.ts:1105-1126` reads YAML, parses the SQLite overlay, merges and hydrates channel secrets on each `getAppConfig()` call. | Deferred; cache invalidation must cover config writes, vault updates and external file changes. |
| G8 | CONFIRMED (SQLite polling); CONTEXT-DEPENDENT (overbuilt) | `global-resource-arbiter.ts:59` defaults to 150ms polling; acquisition updates waiter rows and tries SQLite lease acquisition. This supports cross-process coordination, so replacing it with an in-process mutex would break multi-process ownership. | No simplification. Consider reducing polling/write churn without removing cross-process semantics. |
| G9 | PARTIAL | `index.ts` wires `FileMemoryService`, `MemoryGovernanceStore`, `SqliteMemoryIndex` and `GlobalMemory`; they have different persistence/governance/index responsibilities. | Deferred; benchmark and retrieval parity required before consolidation. |
| G10 | CONFIRMED risk; mitigations now PARTIAL/IMPLEMENTED | `/api` is session guarded; model probe/fetch endpoints previously risked forwarding stored credentials to caller-selected origins. | FIXED in source paths reviewed: exact browser Origin validation; credential-origin guard requiring an explicit request API key for a changed origin; shared `safeProviderFetch` resolves and pins DNS, blocks reserved/link-local/metadata targets, blocks redirects, enforces HTTPS remotely and caps response bytes. Remaining: full Gateway integration tests for every route and review of other non-provider HTTP clients. |
| G11 | CONFIRMED in original; FIXED in current tree | Original sessions defaulted to non-expiring and stored raw tokens. | Fixed: random cookie tokens are stored as SHA-256 digests; existing rows migrate transactionally while existing cookies remain valid; default expiry is 24 hours with sliding renewal and a 31-day cap. Non-expiring sessions require explicit `session_no_expiry: true` owner opt-in. |

### SDK / Plugin Contracts (S1–S8)

| ID | Verdict | Evidence / impact | Outcome |
|---|---|---|---|
| S1 | CONFIRMED | Original `config/tools.yaml` enabled execution, undeclared permissions, wildcard permissions, network, secrets, writes, shell and unsafe host execution. | Fixed shipped defaults: plugin execution off, empty permission allowlist, no undeclared grants, no network/secrets/write/shell, unsafe host execution off. `config/agent.yaml` also defaults host execution, browser/computer control, unrestricted path access and automatic approval off. Explicit user config overlays can still opt in. |
| S2 | CONFIRMED | Original `plugin-contract-runtime.ts` used Linux `unshare` user/mount/pid/network namespaces without pivot_root or a separate filesystem root. Windows/macOS had no equivalent isolation. | Fixed the false enforcement claim: the namespace-only launcher is removed, `osSandboxAvailable()` now returns false until a rootfs-backed sandbox is implemented, and the runtime blocks isolation-requiring plugin entrypoints unless `allow_unsafe_host_execution: true` is explicitly set. Full cross-platform sandbox remains deferred. |
| S3 | CONFIRMED | `plugin-contract-runtime.ts` scans at most 256 KiB of entrypoint source with static capability rules. Dynamic/obfuscated access can evade it. | Keep advisory only; runtime policy remains the actual gate. Full runtime boundary deferred. |
| S4 | FALSE (dead-code claim) | `ProviderRegistry` constructs and registers built-in provider plugins; core `PluginRegistry` is used by built-in capability/catalog paths. These are separate domain contracts, not proven dead code. | No deletion. |
| S5 | PARTIAL | `plugin-marketplace-readiness.ts` is substantial and its readiness output is used by plugin/catalog/reporting paths. Marketplace-related scoring may exceed current needs, but removal would affect live UI/API surfaces. | Deferred. |
| S6 | PARTIAL | Runtime and descriptor status values include metadata-only/partial/config-only/unsupported states. A complete API/UI semantic audit was not completed. | Deferred; avoid changing status contracts without UI/API tests. |
| S7 | CONFIRMED | `plugin-contract-runtime.ts` previously exported mixed-case `Miki_*` only, while the rest of the project reads `MIKI_*`. | Fixed: canonical uppercase variables plus legacy mixed-case aliases in `buildPluginEnvironment()`. |
| S8 | FALSE | `buildPluginEnvironment()` passes a small allowlist (`PATH`, `HOME`, `TEMP`, platform equivalents) rather than all of `process.env`. | Preserved allowlist; no change to broad environment inheritance. |

### Tools (T1–T7)

| ID | Verdict | Evidence / impact | Outcome |
|---|---|---|---|
| T1 | CONFIRMED | `terminal-tool.ts` previously returned `approval: auto` for destructive `terminal_run`, `terminal_kill` and `delegate_coding_agent`. | Fixed: these tools now require approval. `terminal_status` remains read-only/automatic. Explicit sandbox-owner auto-approval remains an owner-controlled mode. |
| T2 | PARTIAL | Safe-mode blocklist is regex-based and cannot be a security boundary; safe mode is not universally enabled. | Approval is now required for terminal execution. Regex remains advisory; OS-level execution isolation is deferred. |
| T3 | CONFIRMED | The top-level `permissions:` keys in `config/tools.yaml` (`shell_execute`, `file_read`, `file_write`, etc.) have no direct consumer found in source search; actual runtime controls are read elsewhere. | Deferred: remove only after schema/UI/config compatibility migration. |
| T4 | PARTIAL | `resolveToolApproval()` centralizes learned policy, policy decisions, auto-approve owner mode, tool metadata and risk handling. Multiple policy sources remain, but it is not simply ten unrelated resolvers. | No broad rewrite. Confirmed hard blocks remain higher priority. |
| T5 | PARTIAL | Gateway tool modules include adapters/re-exports to core tool implementations. Some are deliberate dependency boundaries. | Deferred; preserve package public API. |
| T6 | PARTIAL (improved in third pass) | The former fixed 420-character tool-description and 140-character parameter-description cuts are removed as universal limits. `tool-schema-budget.ts` now scales compact metadata from 420 chars for small windows to 8,000 chars at 100k tokens (bounded at 12,000); the complete schemas are still used for the initial fit check. | Added a context-scaling helper and unit tests. Jest execution remains blocked by missing dependencies. Very large individual descriptions may still be clipped at the explicit 12,000-character safety ceiling. |
| T7 | PARTIAL | Terminal tool defaults and config expose different timeout knobs; the exact end-to-end precedence is not fully documented. | Deferred; document and test configured vs hard deadline before changing. |

### Skills (K1–K6)

| ID | Verdict | Evidence / impact | Outcome |
|---|---|---|---|
| K1 | PARTIAL | Some signed plugin registry paths verify SHA-256 and Ed25519 signatures (`plugin-management-router.ts:162-172`), but the skill manager's import path uses source/scan flow and does not universally establish a signed provenance chain. | Deferred; add provenance/checksum metadata to every supported source path. |
| K2 | CONFIRMED | `skills/manager/scan.ts:20-60` defines seven static heuristic rules. The file itself describes them as install-time signals, not proof of malice. | No false security claim; keep advisory. |
| K3 | PARTIAL | `skill_run` and `file_run` invoke host processes through `runWorkspaceFile`; there is no cross-platform OS sandbox. Environment inheritance is separately configurable. | Fixed default: file/skill execution and environment inheritance are off; tools request approval by default and their descriptions now disclose host-process filesystem permissions/no OS sandbox. Explicitly enabling scripts still executes them as host processes; real isolation remains deferred. |
| K4 | CONFIRMED | `skills/manager` and `skills/installer` are distinct stores/installers and are connected by bridges. | Deferred; preserve installed skills and registry data during any migration. |
| K5 | CONFIRMED | 41 skill manifests occupy about 2.2 MB; templates/assets are about 1.34 MB versus about 331 KB of SKILL.md text. | Deferred; on-demand asset loading is preferable to deleting templates. |
| K6 | PARTIAL (major issue fixed in third pass) | The prior `skill_read` returned only the first 40,000 chars with no continuation. `buildSkillsContext` still keeps a small 6,000-char discovery index, but it advertises `skill_search`/`skill_list` for on-demand lookup rather than embedding every instruction. | `skill_read` now returns instruction pages with `offset`, `next_offset`, `total_chars`; supporting files use byte paging with `offset_bytes`, `next_offset_bytes`, `total_bytes`. UTF-8 boundaries are preserved. Dedicated regression tests are added but could not run without Jest. Context-adaptive page sizing remains future work. |

## Local LLM / 100k+ context

- **/props exists and is used:** `local-runtime.ts:401-405, 827-855` reads `n_ctx` from llama-server `/props` and caches per-slot context. The earlier claim that `/props` was not integrated is false.
- **parallel division exists:** `local-runtime.ts:614` passes `--parallel`; the runtime context calculation uses per-slot context (`855+`). The real server-reported context must remain the authority.
- **Adaptive timeout exists and was strengthened:** local connect timeout is 5 s; default first-token hard cap is 30 min; measured prompt size and prefill speed can extend the cap up to 60 min; inter-token idle defaults to 60 s; local non-stream calls default to 30 min. Owners can override with `MIKI_LOCAL_LLM_*` values. The first-token deadline is absolute and SSE comment heartbeats do not count as model output or reset the deadline.
- **Gateway completion now uses the same DNS-pinned safe transport** and a 30-minute local request timeout. It remains a distinct provider completion implementation, so provider-client consolidation is not complete.
- **`/props` exists and is used:** `local-runtime.ts` reads `n_ctx` and per-slot context; no live llama-server was available to verify actual runtime values for a configured 100k+ model.
- **Third pass now pages long Skills instead of silently truncating them:** default 40,000-character `SKILL.md` response pages can be continued with `next_offset`; supporting files can be continued with `next_offset_bytes` and preserve UTF-8 boundaries. The 6,000-character Skills catalog remains a compact discovery index, not the full instruction body.
- **Tool schema descriptions now scale with context:** 100k tokens permit 8,000 characters per compact description (bounded at 12,000); small windows retain a 420-character floor. Very large descriptions may still be clipped at this explicit ceiling.
- **Prefix-cache ordering and extra LLM call count were not benchmarked in this pass.** No changes made without measurements.

## Changes made in the first remediation pass

1. `config/tools.yaml`
   - `runtime.plugin_contracts.allow_execution=false`
   - `allow_channel_runtime=false`
   - `allow_undeclared_permissions=false`
   - `allowed_permissions=[]`
   - network/secrets/filesystem-write/shell disabled
   - `require_os_sandbox=true`, `allow_unsafe_host_execution=false`
2. `packages/core/src/plugins/tools/terminal-tool.ts`
   - destructive terminal tools now return `approval: required`.
   - updated safety documentation.
3. `packages/gateway/src/plugins/tools/terminal-tool.test.ts`
   - updated expected approval behavior.
4. `packages/core/src/plugins/plugin-contract-runtime.ts`
   - canonical `MIKI_*` environment names added; legacy aliases retained.
5. `packages/core/src/plugins/plugin-contract-runtime.test.ts`
   - asserts canonical and legacy environment variables are both present.
6. `packages/core/src/plugins/providers/model-router.ts`
   - `allow_cloud_fallback` is false unless explicitly true.
   - `max_attempts` is finite, default 4, clamped to 1..8.
   - explicit fallback lists are truncated to the configured total-attempt budget.
7. `packages/gateway/src/agent/agent-runtime.ts`
   - local primary filters cloud fallback routes unless opt-in is true.
   - configured foreground iteration, wall-time and inactivity limits are honored with finite defaults.
   - final combined credential/model/catalog route candidates are deduplicated and capped (same-model retries and Engine route switches use the same per-run recovery counter).
8. `packages/core/src/plugins/providers/model-router.test.ts`
   - tests explicit cloud consent and finite fallback caps.
9. `packages/core/src/engine/retry-policy.ts`
   - permanent credential/billing retry defaults to false.
10. `packages/core/src/engine/retry-policy.test.ts`
    - asserts permanent retry is disabled by default.
11. `packages/core/src/autonomy/autonomous-supervisor.ts`
    - retrying permanent provider errors requires explicit config true.
12. `packages/core/src/autonomy/autonomous-supervisor-verification.test.ts`
    - updates default retry expectation.
13. `packages/config/src/schema.ts`
    - documents finite model routes and explicit cloud-fallback consent.
14. `packages/gateway/src/index.ts`
    - adds exact Origin validation for browser-originated `/api` requests after the session guard; no-Origin CLI/bridge clients remain supported and shared-secret webhook ingress is exempt.

## Additional changes made during the second independent pass

- Added `packages/core/src/plugins/providers/safe-fetch.ts` and its tests as a shared provider transport. DNS answers are checked and pinned for the connection; blocked/reserved/link-local/metadata destinations and mixed public/private answers are rejected; remote providers require HTTPS; redirects are not followed; response bodies remain streaming and are byte-capped.
- Routed Core provider adapters, local llama.cpp runtime, provider health/catalog probes and Gateway provider/model/completion calls through the shared transport. This centralizes HTTP transport safety but does **not** yet unify the provider client API or Gateway completion logic.
- Added `packages/gateway/src/security/provider-credential-origin.ts` and tests so a caller-selected different API origin cannot receive a saved/environment credential implicitly; a request-supplied credential is required for an origin override.
- Added exact browser `Origin` validation for authenticated Gateway `/api` routes while retaining no-Origin CLI/bridge compatibility and the existing shared-secret webhook path.
- Added `session-token.ts` and tests. Auth session tokens are hashed at rest, legacy rows are migrated transactionally, default expiry is 24 hours with sliding renewal and a 31-day maximum. Non-expiry requires the explicit `session_no_expiry: true` owner setting.
- Updated the launcher session settings API/UI to use a bounded session timeout and explicit non-expiring-session switch.
- Removed the unsafe implication that Linux `unshare` namespaces provide filesystem-root isolation. `osSandboxAvailable()` now reports false until a real rootfs-backed sandbox is implemented; isolation-required plugin execution fails closed unless unsafe host execution is explicitly enabled.
- Updated file/skill script tool descriptions to disclose host-process execution and the absence of OS isolation. Script execution and inherited environment remain off by default.
- Added bounded local-prefill timing and streaming fixes: 30-minute first-token hard-cap default, adaptive allowance up to 60 minutes based on measured prefill, a 60-second inter-token idle timeout, and an absolute first-data-event deadline. SSE comments/heartbeats do not count as model output or extend that hard cap.
- Preserved the actual retryable `EngineLLMError` after streamed retry exhaustion rather than replacing it with a generic message.

The original `prompt.md` is copied byte-for-byte into this project root (SHA-256: `56f1da96990d6c44c716f261587dda9e7be206dcf4ecf289d1977f219a501619`).

## Remaining high-priority work (not completed)

1. Cross-platform OS sandbox for plugin and skill scripts; until then script execution must remain disabled by default. Linux `unshare` is not a filesystem root sandbox.
2. Full Gateway integration coverage for all API Origin/CSRF, provider credential-origin and SSRF/DNS-rebinding cases. Focused transport checks and added UI/Gateway test source exist, but Jest/Vitest could not run in this environment.
3. One shared end-to-end attempt budget spanning engine retry, route fallback, replay and durable autonomy. Engine retry and provider/model/credential fallback now share one per-run ceiling; replay and autonomy have separate bounded/owner-configured limits. A single persisted ledger spanning durable autonomy relaunch remains outstanding. The shipped config still explicitly chooses `unlimited_budgets: true` for persistent autonomous goals.
4. Provider-client consolidation: there are still separate `openai-compatible-adapter`, `llm-client` and Gateway completion implementations, even though provider HTTP now shares `safeProviderFetch`.
5. Gateway route/service decomposition and versioned SQLite migration runner; `index.ts` remains 3,536 lines and `agent-runtime.ts` 3,431 lines in the fourth-pass working tree.
6. Cache `getAppConfig()` with deterministic invalidation on YAML, SQLite overlay, vault and model updates.
7. Skill instruction/supporting-file paging and context-scaled tool schema descriptions are implemented in the third pass; remaining work is context-adaptive page sizing, retrieval-quality verification, and review of the explicit 12,000-character description ceiling.
8. Skill install provenance/checksum coverage, one canonical skill store, and review of top-level unused `permissions:` config block.
9. Memory subsystem benchmarking and retrieval/write-path consolidation.
10. Canonical model source-of-truth consolidation. Provider baseUrl precedence and longest-prefix selection are implemented; their regression tests are added but not run without Jest.
11. Live llama-server verification of 100k+ `n_ctx`, `--parallel`, KV cache reuse, prefix ordering and tool-call parse/repair.
12. Full Jest/Vitest/native/build/verify suites; current Node/dependency environment blocks them.



## Second independent source pass (2026-11-27)

This second pass treated the previous report and previous ZIP as untrusted claims and re-opened the source. It found and corrected additional issues: Gateway provider requests did not use the provider-safe transport; a credential-origin guard alone did not stop DNS rebinding; session hashing/expiry and the default agent execution policy needed verification; the first intermediate local timeout change had removed a useful hard cap; SSE heartbeats could be mistaken for model output; and the fetch client used a per-read rather than absolute first-token deadline. The final working tree uses a bounded local prefill timeout (30-minute default, adaptive up to 60 minutes), preserves the true timeout error, and does not let heartbeat comments extend the hard cap. It also no longer treats Linux namespaces without filesystem-root isolation as an OS sandbox.

### Current verification matrix

| Check | Result | Evidence / limitation |
|---|---|---|
| YAML parse: `config/agent.yaml`, `config/tools.yaml` | PASS | Both parse successfully. |
| Safe-default configuration assertions | PASS | 17 assertions cover bypass, workspace/path limits, approvals, host execution, remote terminal, environment inheritance, sensitive paths and plugin contract permissions. |
| `scripts/settings-runtime-contract.test.mjs` | PASS | Runtime setting contracts. |
| `npm run test:architecture-layout` | PASS | Repository architecture contract. |
| `npm run test:cookie` | PASS | 2/2 Node built-in tests. |
| `npm run test:model-manager` | PASS | 13/13 Node built-in tests. |
| Changed TS/TSX syntax transpile | PASS | 62 recently modified TS/TSX files checked. |
| Strict standalone TypeScript check | PASS | Safe transport, timeout policy, session hash and credential-origin modules. |
| Provider transport manual runtime harness | PASS | Public/private/reserved IP policy, DNS-pinned local loopback request, streaming, redirect non-follow, response cap and bounded/adaptive local timeout. |
| Provider stream heartbeat/hard-cap harness | PASS | Both adapter and fetch client accept heartbeat during prefill; repeated heartbeat cannot extend the absolute first-token deadline in the fetch client. |
| `npm run build` | BLOCKED | Build pipeline passed architecture-layout then stopped at the native SQLite gate because `better-sqlite3` is missing. |
| `npm run test:native` | BLOCKED | `better-sqlite3` package is absent because dependency install did not complete. |
| `npm run test:skills` | BLOCKED | Built artifact `packages/core/dist/plugins/skills/manager/skill-search.js` is absent; full build could not be run. |
| `npm run verify:workflow` | FAIL/BLOCKED | Required `miki-agent-test/` scaffold files are absent from this source snapshot. |
| Full Jest/Vitest and root build | BLOCKED | `npm ci` timed out; Jest/Vitest/native dependency packages missing; current Node is 22.16.0 but package engine requires >=22.19.0. |
| Live local-model integration | NOT RUN | No llama-server/model instance was supplied or available; context/parallel/KV cache results are not claimed. |

Cloud fallback now requires both a persisted owner configuration setting (`agent.model_router.allow_cloud_fallback: true`) and a default-off per-message consent checkbox in the UI. The manual test harness is supplemental, not a substitute for the repository's complete Jest/Vitest/build suite. Heartbeat/prefill and plugin sandbox regression tests were added to the provider/plugin test suites but could not be executed because Vitest/Jest are absent in the current install. The changed files are included in the ZIP, but the full project is **not certified build-clean** in this environment. No claim of complete remediation is made.


## Third independent implementation pass (2026-11-27)

The third pass reopened the original ZIP, original 47,990-byte `prompt.md`, and the prior v2 remediation ZIP. The prior reports were treated as claims to re-check, not as proof. The working tree was based on v2 so verified earlier protections remain intact; the exact original `prompt.md` was copied into the project root again.

### Additional source changes

- `packages/core/src/plugins/skills/manager/skill-store.ts`: `readFile()` now accepts a byte offset and returns page metadata (`offsetBytes`, `nextOffsetBytes`, `totalBytes`). Pages avoid splitting UTF-8 code points; limits are validated (1 byte to 1 MiB); path containment and symlink checks remain in place.
- `packages/core/src/engine/skill-tools.ts`: `skill_read` no longer silently stops at the first 40,000 characters. It returns `offset`, `next_offset`, `total_chars` and `truncated`, and describes the exact continuation behavior. Instruction offsets never split a UTF-16 surrogate pair; supporting files accept `offset_bytes` / `limit_bytes` and return snake_case pagination fields while preserving UTF-8 code points. Existing calls with only `{name}` still return the first 40,000 characters for compatibility.
- `packages/core/src/engine/agent-engine.ts` and new `tool-schema-budget.ts`: compact tool/parameter descriptions now use a context-dependent limit rather than fixed 420/140-character limits. The helper yields 420 chars for small windows, 8,000 at 100k tokens and a 12,000-character maximum. Tool schema fit checks still use full registered schemas and the existing 40%-of-context schema budget.
- Added regression test source in `skill-tools.test.ts`, `skill-store.test.ts` and new `tool-schema-budget.test.ts`.

### Third-pass verification

- TypeScript transpile/syntax diagnostics: **PASS**, zero diagnostics in all 7 changed/added TypeScript files (the 2 implementation files, AgentEngine, helper and 3 test files).
- UTF-8 byte-pagination runtime harness: **PASS**, reconstructed `alpha🙂beta` from successive page reads without loss or replacement characters.
- UTF-16 instruction-page boundary harness: **PASS**, a supplementary Unicode emoji placed exactly across a 20,000-code-unit page boundary remains intact and page offsets advance without a gap or duplicate.
- Tool schema context-budget helper runtime harness: **PASS** for 2,048 / 8,192 / 32,000 / 100,000 / 200,000 token windows and unknown context.
- `node scripts/settings-runtime-contract.test.mjs`: **PASS**.
- `npm run test:architecture-layout`: **PASS**.
- `npm run test:cookie`: **PASS** (2/2).
- `npm run test:model-manager`: **PASS** (13/13).
- Added skill paging and schema-budget Jest test source: **NOT RUN** because Jest dependencies are unavailable.
- `npm ci --ignore-scripts --no-audit --no-fund --prefer-offline`: **BLOCKED/TIMED OUT**; `node_modules` remained incomplete (4.7 MB, no Jest/Vitest/better-sqlite3).
- `npm run test:native`: **BLOCKED**, missing `better-sqlite3`.
- `npm run build`: **BLOCKED** at the native SQLite preflight for the same missing dependency. Node remains v22.16.0 while package engine is `>=22.19.0`.
- `tsc -p packages/core/tsconfig.json --noEmit`: **BLOCKED** because local `@types/jest` and `@types/node` are not installed. Do not confuse transpile syntax checks with full typecheck.
- `npm run verify:workflow`: **FAIL/BLOCKED**, because the expected `miki-agent-test/` scaffold and verify script are missing from the supplied source ZIP.
- `npm run test:skills`: **BLOCKED**, because the required `packages/core/dist/plugins/skills/manager/skill-search.js` build artifact does not exist; the full core build is blocked earlier.
- `npm run test:gateway`: **BLOCKED**, because `node_modules/jest/bin/jest.js` is not installed. No Gateway Jest/Vitest tests ran.

### Remaining status after third pass

K6 is now **PARTIAL** rather than fully open: long instruction and support files can be paged, but context-adaptive page sizes and a real model-driven long-skill retrieval test remain outstanding. T6 is **PARTIAL**: fixed 420/140 caps are replaced by an adaptive limit, but an explicit 12,000-character maximum remains. No claims are made that full integration, native build, release qualification, cross-platform sandboxing, provider-client consolidation, or Gateway decomposition are complete.


## Fourth independent implementation pass (2026-11-27)

The fourth pass continued from the third-pass working tree and reopened the remaining sections of the original `prompt.md`. It implemented the remaining source-level changes that could be made without a broad database/API migration or a security boundary that this environment cannot provide. The original `prompt.md` remains byte-for-byte preserved.

### Additional source changes

- Added per-message cloud-fallback consent end-to-end: chat composer checkbox (default off), WebSocket `message.send` payload validation, Gateway turn-runner propagation and AgentEngine fallback-route gating. The persisted owner setting is still required as a second gate. Retry frames cannot carry the consent bit.
- AgentEngine now consumes one finite per-run recovery counter for both same-model transient retries and model/provider/credential route fallback. Default ceiling is 10 per run; per-turn ceiling remains 3.
- Replay recovery now has its own durable cap: default six attempts per message and 30-day expiry, configurable using `MIKI_REPLAY_MAX_ATTEMPTS`, `MIKI_REPLAY_TTL_HOURS` and `MIKI_REPLAY_CONCURRENCY`. This does not pretend to be the same ledger as durable autonomy.
- Durable autonomy now honours `autonomy.unlimited_budgets`. When false, each autonomous Engine invocation receives finite tool/token/wall-time limits; scheduled attempts, queue depth and goal retries also have finite limits. These are invocation-level budgets, not a cumulative ledger across every planning/audit/goal phase in a supervisor cycle. The shipped config retains an explicit `unlimited_budgets: true` owner choice, so persistent autonomous goals remain intentionally unbounded by default in that template.
- Provider plugin catalog metadata is cached with a bounded 30-second default TTL (maximum 300 seconds) and invalidated on unregister/shutdown. Model resolution now prefers exact model IDs then the longest prefix; equal-length conflicting matches fail closed. Base URL precedence is explicit request override, catalog URL, then manifest `ui.defaultApiBase`.
- `config/.env.example` now matches the 30-minute local first-token timeout default and documents replay bounds.

### Fourth-pass verification

- TypeScript syntax transpile: **PASS**, 62 recently modified `.ts` / `.tsx` files, zero syntax diagnostics. This is a syntax check, not a full TypeScript typecheck.
- Provider registry runtime harness via `ts-node`: **PASS** for longest-prefix resolution, repeated-completion catalog caching, unregister invalidation, manifest default URL fallback, and explicit-vs-catalog base URL precedence.
- YAML parse: **PASS**, `config/agent.yaml` and `config/tools.yaml`; a final focused security check confirmed 10 critical deny-by-default settings.
- `node scripts/settings-runtime-contract.test.mjs`: **PASS**.
- `npm run test:architecture-layout`: **PASS**.
- `npm run test:cookie`: **PASS** (2/2).
- `npm run test:model-manager`: **PASS** (13/13).
- Newly added Jest regression tests for per-message cloud consent, shared recovery budget, provider catalog cache/prefix/baseUrl, replay limits and bounded autonomy: **NOT RUN**, because Jest/Vitest are not installed in the incomplete dependency tree.
- `npm run build`: **BLOCKED**, architecture layout passed, then `test:native` failed because Node cannot resolve `better-sqlite3`; no frontend/core/gateway bundle was produced.
- Full build/typecheck/integration tests: **BLOCKED**; current runtime is Node `v22.16.0`, project requirement is `>=22.19.0`, dependency installation timed out, and `better-sqlite3`/Jest/Vitest are missing.
- Live 100k+ local model validation: **NOT RUN** because no local llama-server/model profile was available.

### Remaining status after fourth pass

The original prompt is **not fully complete**. Remaining work includes a genuine cross-platform OS sandbox; per-plugin trust/capability lifecycle; full Gateway integration security tests; one durable retry ledger across Engine, replay and autonomous-goal relaunch; provider client and registry consolidation; safe Gateway decomposition; versioned SQLite migrations; config-cache invalidation; memory architecture benchmark; skill provenance/signature coverage; context-adaptive skill paging; canonical model/context source-of-truth; and real local-model benchmarking. Do not treat the source ZIP as a production-certified release until the full supported Node/dependency environment passes build, typecheck and test suites.
