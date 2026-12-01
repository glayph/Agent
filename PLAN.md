# Miki remediation plan (second source pass)

Date: 2026-11-27  
Source of truth: the supplied `Miki - Autonomous Ai Agent .zip` plus the original `prompt.md`. The previous remediation ZIP/report was treated as untrusted and re-checked against source.

## Goal

Improve Miki's security and runtime correctness while preserving its local-first autonomous-agent design, installed data formats, provider behavior, and explicit owner-controlled capabilities. Never mark work complete without source evidence and a relevant verification result.

## Current state

### Implemented in the current working tree

- Plugin contract runtime disabled by default; no wildcard permission grant, undeclared permission grant, unsafe host execution, network, shell, secrets or filesystem writes by default. The runtime no longer treats Linux namespaces as a filesystem sandbox; isolation-requiring entrypoints are blocked unless unsafe host execution is explicitly opted into.
- Agent defaults deny bypass-restrictions, auto-approval, unrestricted paths, sensitive/hidden paths, workspace-root mutation, environment inheritance, terminal execution, remote terminal, browser and computer control. File/skill script execution is disabled by default.
- Destructive terminal operations have required-approval metadata; read-only terminal status remains non-mutating.
- Plugin child process uses canonical `MIKI_*` metadata while retaining legacy aliases and environment allowlisting.
- Local-primary to cloud-provider fallback requires explicit `agent.model_router.allow_cloud_fallback: true`.
- Model fallback route candidates have a finite limit (default 4 total candidates, maximum 8). Permanent credential/billing retry is off by default; heartbeat opt-in is explicit.
- Foreground runtime honors finite tool iteration, wall-time and inactivity settings (100 iterations, 30 minutes and 15 minutes by default). Background inactivity can be explicitly set to 0.
- Gateway `/api` exact-origin checks protect browser-originated requests; no-Origin command-line/bridge requests remain compatible, and webhook ingress uses its shared-secret policy.
- Provider credential forwarding to a different caller-supplied origin requires an explicitly request-supplied API key. Cloud fallback now requires a persisted owner config opt-in plus a default-off, visible per-message consent checkbox; the consent bit is excluded from retry frames.
- Core and Gateway provider HTTP requests use `safeProviderFetch`: URL validation, DNS resolution/pinning, reserved/link-local/metadata address rejection, redirect non-follow, HTTPS for remote providers, incremental response streaming and response-size cap.
- Session tokens are hashed at rest; legacy rows are migrated transactionally; 24-hour default sliding expiry with a 31-day cap; non-expiring sessions require explicit owner opt-in.
- Local LLM timeout model: 5-second connect probe, 30-minute first-token default, prompt-size/measured-prefill adaptation up to 60 minutes, 60-second inter-token idle default, and 30-minute non-stream local timeout. The Gateway's separate local completion path now uses the safe transport and a 30-minute timeout.

## Work sequence and gates

### Phase A — Security defaults and data egress (partially implemented)

Done: default-deny shipped config, explicit terminal approval metadata, cloud-fallback opt-in, Origin checks, credential-origin guard, DNS-pinned transport, hashed/expiring sessions, and removal of the false Linux namespace-as-filesystem-sandbox claim. Plugin entrypoints requiring isolation are now blocked unless unsafe host execution is explicitly opted into.

Remaining:
1. Add full Gateway integration tests for cross-origin browser mutations, credential forwarding, redirect behavior, DNS rebinding, reserved ranges and local-provider exceptions.
2. Implement or integrate a real cross-platform rootfs-backed OS sandbox for plugin/skill scripts. Until that exists, keep execution disabled by default; unsafe host execution must remain an explicit owner exception.
3. Complete per-plugin grants and permission lifecycle. Static source scanning remains advisory only.

Gate: all direct API transport and authentication tests must run in CI under the supported Node version; owner data must remain intact across session migration.

### Phase B — Correctness (partially implemented)

Done: finite provider candidate cap; permanent credential/quota retries off by default; config/env foreground runtime limits; shared provider transport; extended local timeout policy; visible per-message local-to-cloud consent plus persisted owner setting; shared Engine per-run retry/fallback ceiling; bounded replay policy; configurable finite durable-autonomy limits when `unlimited_budgets: false`.

Remaining:
1. Build one durable attempt ledger spanning Engine retries, provider candidates, replay and autonomous-goal relaunch. Engine-local retry/fallback is unified; replay and durable autonomy retain separate budget scopes for now. Trace a single request ID through each scope and avoid silently summing independent retry layers.
2. Consolidate duplicate provider clients after parity tests for SSE, tools, Gemini normalization, errors, cancellation and local timeout behavior.
3. Provider base URL precedence and longest-prefix logic are implemented with regression-test source; execute those tests in a full Jest environment. Map the one authoritative model-selection source before schema migration.
4. Run real llama-server tests for `/props` `n_ctx`, `--parallel`, context budget agreement, KV cache reuse, 100k+ prefill and tool-call parse/repair fallback.
5. Benchmark prompt prefix ordering and optional LLM call count before optimization; do not change semantic order blindly.

Gate: local context/timeout tests must use slow fake providers and a real llama-server test profile; no unsupported backend flags assumed.

### Phase C — Skills and Tools architecture (not completed)

1. Keep script execution off unless a security-reviewed runtime boundary exists.
2. Add provenance/checksum/signature checks on all skill install paths, not only some signed plugin paths.
3. Skill instruction/supporting-file paging and context-scaled tool description limits are now implemented with regression test source. Remaining: context-adaptive page sizes, model-driven large-skill retrieval tests and a policy for descriptions exceeding the 12,000-character ceiling.
4. Resolve the unused top-level `permissions:` block through a schema/UI/config migration; do not leave dead settings that appear authoritative.
5. Consolidate skill manager/installer only after installed-skill migration and rollback tests.
6. Consolidate tool registry only where actual duplicate lifecycle responsibilities are proven. Keep separate provider and Markdown skill domain contracts where appropriate.

### Phase D — Gateway, config and memory architecture (not completed)

1. Extract `index.ts` route groups into routers/services one group at a time with route parity tests.
2. Introduce versioned SQLite migrations and rollback/backup validation.
3. Split the `agent-runtime.ts` closure into model resolution, tool policy/execution, lifecycle/retry, context/memory and autonomy adapters.
4. Cache config safely only after enumerating all invalidation paths: YAML changes, SQLite overlay, vault changes, model changes and external file updates.
5. Benchmark memory read/write/search and prove canonical source/retention semantics before consolidating any store.
6. Keep cross-process leases until single-process deployment is an explicit supported constraint.

### Phase E — Full verification (blocked in this environment)

Required under Node >=22.19.0 with lockfile dependencies installed:

- Complete workspace build and typecheck.
- Full Jest/Vitest unit suites, native SQLite tests, skill bundle tests, Gateway integration tests.
- `npm run verify`, `npm run verify:workflow`, release checks and platform qualification as appropriate.
- Security tests for origin/CSRF, provider SSRF/DNS rebinding, secret forwarding, session expiry/revocation, plugin default deny, skill archive traversal and tool approval.
- Regression tests for fallback budget, permanent retry, streaming cancellation, slow prefill, context/per-slot division, config invalidation and model precedence.

## Architecture decisions

- `safeProviderFetch` is a shared transport boundary, not yet the one canonical provider client. Provider-specific adapters may retain distinct request/response semantics until parity tests exist.
- The current plugin contract runtime does not provide an enforced OS sandbox. Linux namespaces without a separate filesystem root are not treated as one. Isolation-requiring plugins remain blocked unless `allow_unsafe_host_execution: true` is explicitly configured; file/skill script tools also disclose that they run as host processes.
- Local providers may use explicitly classified private/loopback endpoints; reserved, link-local and metadata destinations remain blocked. Remote providers must use HTTPS. Redirects are not followed.
- `isModelReady` availability semantics and plugin marketplace metadata are not removed without evidence of a live behavioral defect.
- Cross-process SQLite resource leases are retained because the project supports multiple Gateway/process ownership scenarios.
- Durable autonomous goals remain persistent and retryable by design in the shipped `unlimited_budgets: true` configuration. This is distinct from a single provider model-call retry budget and remains a documented residual risk until a unified autonomy budget is designed.

## Environment blockers

- Available Node: `v22.16.0`; package requires `>=22.19.0`.
- `npm ci --ignore-scripts --no-audit --no-fund` timed out. Jest, Vitest and `better-sqlite3` were not available.
- No live llama-server/model profile was provided.
- `verify:workflow` expects `miki-agent-test/` scaffolding not present in the supplied source snapshot.

## Release rule

Do not call this project fully remediated or build-clean until Phase E passes. Keep deferred and blocked tasks visible in `TODO.md` and `REPORT.md`.


## Third pass additions

- Skill reads are now resumable. `skill_read` retains its first-page-compatible behavior and exposes continuation offsets for both `SKILL.md` and supporting files. Supporting-file byte pages preserve UTF-8 code-point boundaries.
- Tool metadata compaction now uses the available model context to allocate description characters. The maximum is explicitly bounded; it is not an unlimited expansion.
- Regression test files were added, but cannot be executed until the workspace dependencies and supported Node runtime are available. `verify:workflow`, `test:skills` and Gateway suites were also rerun and are blocked respectively by the missing `miki-agent-test/` scaffold, missing core build artifacts and absent Jest/Vitest dependencies.
- Build/typecheck remains blocked; no release-ready claim is made.


## Fourth pass implementation (2026-11-27)

- Implemented visible per-message cloud-fallback consent across UI, WebSocket validation, Gateway turn creation and Engine route selection. Both the user checkbox and owner configuration must allow cloud egress.
- Unified AgentEngine transient same-route retries and route fallbacks under a per-run recovery budget. Added durable replay limits (six attempts / 30 days by default).
- Made durable autonomy limits conditional on the explicit `unlimited_budgets` setting; when false, finite config defaults and caps are enforced. The shipped config still opts into unlimited durable goals.
- Added provider catalog TTL cache and invalidation; longest-prefix selection; deterministic base URL precedence. Regression test source added.
- Still not one cross-subsystem retry ledger; cross-platform sandbox, provider-client/API consolidation, Gateway/SQLite decomposition, memory/config refactors, full build and real llama-server benchmark remain deferred or blocked.
