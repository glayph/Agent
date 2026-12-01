# Miki remediation TODO — second independent source pass

Status key: `DONE` = changed and focused verification passed; `PARTIAL` = some protection exists, but acceptance is incomplete; `DEFERRED` = not changed because safe migration/parity work is required; `BLOCKED` = could not be verified in the current environment.

## Stage 0 — Source and baseline

- [x] Re-open the original uploaded ZIP and the original `prompt.md`.
- [x] Re-check the previous remediation ZIP claims against current source rather than trusting its report.
- [x] Inspect package scripts, Node engine, config defaults and source layout.
- [x] Correct audit line counts and route/schema counts in `REPORT.md`.
- [x] Preserve the original `prompt.md` in the project root.

## Stage 1 — Audit P1–P10, G1–G11, S1–S8, T1–T7, K1–K6

- [x] Record evidence and verdict for every original audit ID.
- [x] Correct over-broad claims: remote model readiness semantics; Provider/Core PluginRegistry usage; plugin environment allowlist; retryPermanentFailures does not make 400/404 retryable; `/props` context integration; gateway route/table counts.
- [x] Update G2/G4/G10/G11/S1/K3 and local timeout findings after the second source pass.
- [x] Correct the false assumption that Linux `unshare` namespaces provide filesystem-root isolation.
- [x] Implement deterministic longest-prefix provider resolution, explicit baseUrl precedence, and a bounded provider-catalog cache with invalidation. Regression tests added; execution remains blocked by missing Jest/Vitest dependencies.
- [ ] `DEFERRED` Canonical model source-of-truth mapping and full router/SQLite/agent.yaml precedence migration.
- [ ] `DEFERRED` Complete API-level status and semantics audit of plugin marketplace/runtime status UI.

## Stage 2 — Security

- [x] `config/tools.yaml`: plugin contracts disabled by default; empty permission allowlist; no implicit network/secrets/shell/filesystem write/unsafe host execution.
- [x] `config/agent.yaml`: bypass restrictions, all-path access, auto-approval, environment inheritance, sensitive/hidden access, workspace-root mutation and host execution are off by default.
- [x] Disable file/skill script execution by default.
- [x] Set remote terminal execution off; require approval metadata for destructive terminal tools.
- [x] Add exact Origin validation for browser-originated `/api` requests while preserving no-Origin CLI/bridge behavior and webhook shared-secret authentication.
- [x] Add provider credential-origin guard for model test/fetch endpoints.
- [x] Add shared DNS-pinned provider transport: reject reserved/link-local/metadata addresses, mixed public/private DNS answers, remote HTTP and redirects; stream incrementally and cap response size.
- [x] Apply safe provider transport to Core providers and Gateway provider/model/completion requests.
- [x] Hash auth session tokens at rest and migrate legacy rows transactionally.
- [x] Set 24-hour default session expiry with sliding renewal and 31-day maximum; non-expiry requires explicit owner opt-in.
- [ ] `PARTIAL` Full HTTP CSRF/Origin and credential-exfiltration integration tests for every Gateway route.
- [x] Remove namespace-only `unshare` launch path and stop reporting it as an enforced OS sandbox; isolation-requiring plugin entrypoints now fail closed unless an explicit unsafe-host opt-in is set.
- [x] Update `file_run` / `skill_run` descriptions to disclose that they execute as host processes without OS isolation and request approval under the default policy.
- [ ] `DEFERRED` Implement a genuine cross-platform rootfs-backed OS sandbox for plugin/skill scripts. Keep script execution disabled by default; any unsafe-host exception must remain explicit.
- [ ] `DEFERRED` Per-plugin trust grants and complete capability lifecycle.
- [ ] `DEFERRED` Expand skill provenance/checksum/signature verification to every source/install path.

## Stage 3 — Runtime correctness / local LLM

- [x] Add default-off, visible per-message cloud-fallback consent in the composer; consent is sent only with a new `message.send` frame and must be true together with the owner setting `agent.model_router.allow_cloud_fallback`. The consent is not copied into `message.retry` frames. UI/Gateway integration tests are added but blocked from execution.
- [x] Bound provider fallback candidates to default 4 / maximum 8 total candidates.
- [x] Disable permanent credential/billing retries by default; explicit heartbeat opt-in required.
- [x] Make foreground max tool iterations, wall-time and inactivity settings honor config/env with finite defaults.
- [x] Apply shared DNS-pinned transport to provider completion, probes and Gateway completion path.
- [x] Local timeout policy: connect probe 5s; 30-minute first-token hard cap; prompt-size/measured-prefill extension up to 60 minutes; 60-second inter-token idle timeout; 30-minute non-stream default.
- [x] Treat SSE heartbeat/comment frames as transport liveness, not model output; keep one absolute first-token deadline active until the first actual data event. Regression tests added for both provider stream parsers.
- [x] Fix fetch-client first-token timing to subtract elapsed time from the original deadline rather than restarting the full timeout on every heartbeat/read.
- [x] Preserve the underlying retryable `EngineLLMError` from streamed completion instead of replacing it with a generic `The model request failed.` after retry exhaustion.
- [x] Allow the shared transport socket timeout up to 60 minutes so large local prefill is not silently truncated by a 15-minute transport cap.
- [x] Add focused safe-transport and timeout manual runtime checks.
- [ ] `PARTIAL` Engine same-model retry and model/provider/credential fallback now share one per-run recovery budget (default 10); provider candidates remain capped. Replay has a separate durable per-message ceiling (default 6 attempts / 30 days). Bounded autonomy applies finite resource ceilings to each Engine invocation and caps queue depth, scheduled attempts and goal retries when `unlimited_budgets: false`; it is not yet one cumulative budget across planning/audit/goal phases. These are bounded layers, not yet one shared end-to-end budget across the entire durable autonomy lifecycle.
- [ ] `PARTIAL` Merge duplicate provider client implementations after streaming/tool/error/normalization parity tests. Transport is shared and registry catalog work is improved; client interface is not yet unified.
- [x] Provider prefix precedence and baseUrl resolution implemented with regression-test source.
- [ ] `DEFERRED` Canonical context/model source-of-truth and router migration.
- [ ] `DEFERRED` Live llama-server verification for `/props`, `n_ctx`, `--parallel`, 100k+ context, KV-prefix-cache and tool-call fallback.
- [ ] `DEFERRED` Benchmark prefix ordering and remove unnecessary LLM calls only where safety/correctness is preserved.

## Stage 4 — Tools / Skills / architecture

- [x] Review and correct the misleading unused top-level `permissions:` claim in the report; no direct consumer found.
- [ ] `DEFERRED` Migrate or remove the unused `permissions:` config block with schema/UI compatibility.
- [ ] `PARTIAL` Skill instruction and supporting-file reads page with resumable offsets; compact tool-description limits scale to model context. Remaining: context-adaptive page sizes, retrieval quality tests using long real skills, and handling descriptions above the explicit 12,000-character ceiling. The 6,000-character catalog remains a compact discovery index by design.
- [ ] `DEFERRED` Consolidate manager/installer skill storage with backup, migration and rollback.
- [ ] `DEFERRED` Consolidate duplicate tool registry layers only after caller/public API inventory.
- [ ] `DEFERRED` Split Gateway `index.ts` routes/services with endpoint parity tests.
- [ ] `DEFERRED` Versioned SQLite migration runner with backup and rollback tests.
- [ ] `DEFERRED` Split `agent-runtime.ts` closure into testable services.
- [ ] `DEFERRED` Cache `getAppConfig()` with safe invalidation on YAML, SQLite overlay, vault and model changes.
- [ ] `DEFERRED` Memory read/write/search benchmark and source-of-truth plan.
- [ ] `DEFERRED` Retain cross-process resource arbiter until deployment mode formally guarantees single process.

## Stage 5 — Verification

- [x] YAML parse `config/agent.yaml` and `config/tools.yaml`.
- [x] Safe-default configuration assertions.
- [x] `node scripts/settings-runtime-contract.test.mjs` — PASS.
- [x] `npm run test:architecture-layout` — PASS.
- [x] `npm run test:cookie` — PASS (2/2).
- [x] `npm run test:model-manager` — PASS (13/13).
- [x] Changed TypeScript/TSX syntax transpile — PASS (62 recently modified files; zero syntax diagnostics).
- [x] Strict standalone TypeScript check for safe transport, provider timeout, session-token and provider-origin modules — PASS.
- [x] Manual runtime checks for URL/IP policy, DNS-pinned private loopback, streaming, redirects, response cap and local timeout calculation — PASS.
- [x] Manual SSE heartbeat/hard-cap harness for the OpenAI-compatible adapter and fetch client — PASS (accepts heartbeat during prefill; hard cap remains absolute).
- [x] Third-pass TypeScript transpile/syntax check — PASS (7 changed/added TypeScript files; zero syntax diagnostics).
- [x] Fourth-pass TypeScript transpile/syntax check — PASS (62 recently modified TS/TSX files; zero syntax diagnostics).
- [x] Fourth-pass YAML parse — PASS (`config/agent.yaml`, `config/tools.yaml`).
- [x] Final focused security YAML assertions — PASS (10 critical deny-by-default settings).
- [x] Manual UTF-8 pagination harness — PASS (multi-byte emoji split across bounded pages reconstructs without loss).
- [x] Manual tool-schema description budget harness — PASS (small through 200k token windows and unknown context).
- [x] Provider registry runtime harness via `ts-node` — PASS (longest-prefix resolution, catalog TTL cache/invalidation, manifest/catalog/request base URL precedence).
- [x] PyYAML parse and 17 safe-default configuration assertions — PASS.
- [ ] `BLOCKED` Newly added Jest regression tests for skill paging, UTF-8 byte offsets and schema description budgets, provider cache/prefix/baseUrl precedence, per-run cloud consent, unified retry budget, replay limits and bounded autonomy — test runner dependencies unavailable; source tests are added but not run.
- [ ] `BLOCKED` `npm run test:native` — `better-sqlite3` package missing after incomplete install.
- [ ] `BLOCKED` `npm run test:skills` — required `packages/core/dist/.../skill-search.js` build artifact missing.
- [ ] `BLOCKED` Full Jest/Vitest/build — dependency install timed out; current Node 22.16.0 is below required >=22.19.0.
- [ ] `BLOCKED` `npm run verify:workflow` — expected `miki-agent-test/` files are absent from supplied source snapshot.
- [ ] `NOT RUN` Live local model test for 100k+ context and KV-cache behavior; no llama-server profile was available.
- [ ] `BLOCKED` Release qualification and full data-preservation tests until supported build/test environment is available.

## Fourth-pass implementation additions

- Per-message cloud fallback consent is visible in the chat composer, defaults off, and travels only on a new `message.send` payload. The Gateway validates it as a boolean and retry frames cannot carry it. The owner-level `allow_cloud_fallback` setting is still required, so user consent alone does not enable remote egress.
- AgentEngine now counts same-model transient retries and model/provider/credential route fallback against one per-run recovery ceiling (default 10), rather than letting each layer spend an independent full budget. Durable replay is separately capped at 6 attempts / 30 days by default.
- Durable autonomy now reads `unlimited_budgets` instead of assuming it is true. When false, it applies configurable limits for goal retries, scheduled task attempts, actions, tool calls, tokens, run duration and queue depth. The shipped config still explicitly sets `unlimited_budgets: true` to preserve persistent autonomous-goal behavior.
- Provider plugin registry now caches non-null catalog metadata for a bounded 30-second default TTL (configurable with `MIKI_PROVIDER_CATALOG_CACHE_MS`, max 300 seconds), invalidates cache on unregister/shutdown, resolves the most specific model prefix, and uses base URL precedence: explicit per-request override, catalog base URL, then manifest UI default. Regression test source was added but not executed without Jest/Vitest.

## Residual risks (explicitly not DONE)

- Script execution is disabled by default. No genuine cross-platform OS sandbox exists; `file_run` / `skill_run` are host processes if explicitly enabled, and plugin contract execution requiring isolation is blocked unless `allow_unsafe_host_execution: true` is explicitly set.
- The safe provider transport is shared, but provider request clients and Gateway completion logic are not yet one interface. Cloud fallback requires persisted owner config opt-in, not a separate per-conversation confirmation.
- Durable autonomous goal retries/budgets remain persistent/unlimited in the shipped `autonomy.unlimited_budgets: true` design. Provider model-call retries and candidate fallbacks are bounded separately; one end-to-end budget remains unimplemented.
- Full integration/build certification is not possible in the current Node/dependency environment.

Do not change these items to `DONE` without implementing and running their acceptance tests. The repository must not be described as fully remediated/build-clean yet.


## Third-pass update (2026-11-27)

- [x] Re-open original source ZIP, original prompt.md and prior v2 remediation ZIP; use v2 only as a baseline for already-applied source differences.
- [x] Replace silent 40,000-char skill instruction truncation with page offsets and explicit continuation metadata.
- [x] Add supporting-file byte offsets and UTF-8-safe page boundaries to SkillStore and skill_read.
- [x] Keep SKILL.md character pages from splitting UTF-16 surrogate pairs, including one-code-unit requested pages.
- [x] Replace fixed compact tool-description 420/140 caps with a context-dependent character budget (420 minimum, 12,000 maximum).
- [x] Add regression test source for long skill instructions, UTF-8 file pages and context-size description limits.
- [x] Re-run dependency-free settings, architecture, cookie and model-manager tests.
- [ ] `BLOCKED` Execute newly added Jest tests; Jest is not installed after `npm ci` timeout.
- [ ] `BLOCKED` Full `tsc`/workspace build/native SQLite tests; local Node is below the package requirement and required type/native dependencies are missing.
