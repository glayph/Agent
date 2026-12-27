# Miki Capability Report

Date: 2026-12-25

## Executive summary

Miki was exercised across its dashboard, agent core, provider layer, gateway, tools, approvals, browser bridge, channels, memory, file operations, skills, and chat transport. The responsive dashboard and the main HTTP/control paths are operational. Focused regression suites for tool-schema budgeting, replay recovery, channel probing, browser reconciliation, model resolution, and provider timeouts pass after the applied fixes.

The audit also confirmed several remaining limitations. The most important product defect is in the chat WebSocket lifecycle: a run can reach a final agent decision, but the client can receive an `error` event without the expected `node.run_end` completion event. Broad audits also retain failures in chat status/retry behavior, channel delivery, memory-index maintenance, selected planning/verification paths, and some provider edge cases.

## Capability results

| Capability | Result | Classification | Fix / status |
|---|---|---|---|
| Responsive desktop/mobile dashboard | Passed visual and build verification | Working | Compact sidebar/top bar/composer and mobile drawer behavior fixed previously. |
| Protected dashboard/session setup | Passed smoke test | Working | No remaining defect observed. |
| Agent HTTP model turn | Passed smoke test | Working | No remaining defect observed. |
| Tool-enabled HTTP turn | Passed smoke test; `workspace_list` executed | Working | Fake-provider tool-result detection fixed. |
| Control capabilities/state/plan | Passed smoke test | Working | No remaining defect observed. |
| Approval-gated control execution | Passed smoke test | Working | No remaining defect observed. |
| Tool-group disabling | Passed smoke test | Working | No remaining defect observed. |
| Browser capability | Browser bridge/reconciliation suite 6/6 | Intentional/environment-dependent | Miki does not bundle or own a browser. It uses the provided user browser extension or supported OS accessibility backend, as required. |
| File operations | Core file-focused coverage exists; one contract mismatch remains in broad audit | Partly unresolved | `file_delete` synchronous-vs-async expectation needs contract alignment; not changed blindly without confirming public API semantics. |
| Bundled skills discovery | Dedicated skills check previously passed; broad malformed-selector/schema cases remain | Partly unresolved | Skill discovery/approval pagination edge cases remain in audit queue. |
| Provider model resolution | 33/33 focused tests | Working | Arbitrary provider-prefixed model IDs now resolve against stored provider/model entries. |
| Provider timeout policy | 14/14 focused tests | Working | Local first-token default restored to 1,800,000 ms; remote default restored to 120,000 ms; local non-stream budget follows local base. |
| Provider thinking-level mapping | Main mapping/retry paths mostly pass | Partly unresolved | Initial `thinking_level` is preserved and provider-compatible `reasoning_effort` is supplied; unsupported-field fallback remains under edge-case retest. |
| Provider error redaction | Detail text is redacted | Edge-case unresolved | The thrown diagnostic text is sanitized, but Jest still reports a raw secret through the preserved `cause` stack. The cause chain needs safe diagnostic wrapping if callers inspect full error objects. |
| Long SSE streams | Edge-case unresolved | Product/test contract needs correction | A stream with 30 ms data intervals and a 50 ms request timeout still trips a 19 ms first-token deadline in the adapter path. Timeout-profile input propagation must be traced in the compiled/runtime path. |
| Gateway replay recovery | 10/10 focused tests | Working | Unexpected replay exceptions are transient; poison messages retry and quarantine at configured limit. |
| Gateway logger fallback | Fixed | Working | Missing dashboard logger dependencies use a no-op logger. |
| Channels/probe | 15/15 focused tests | Working for probe | Broad Slack/Discord/Telegram runtime/outbox delivery failures remain. |
| Chat WebSocket lifecycle | Failed smoke scenario | Confirmed product defect | Server logs show a final decision on turn 2, but client receives `connection.ready,error` and no `node.run_end`. Event/error ordering or run-finalization emission must be fixed. |
| ChatTurnRunner statuses/retry/cancellation | Broad audit failures | Confirmed unresolved defect cluster | Status transitions, retry history, cancellation, error normalization, and feedback lookup logging need focused repair. |
| Memory indexing | Broad audit failures | Confirmed unresolved defect cluster | Trust revocation, provenance, stale chunk deletion, daily-memory rescanning, superseded preferences, tombstones, vectors, and FTS fallback remain. |
| Planner dependency validation | Conflicting test expectations | Test-contract issue | One test rejects `depends_on: [1]` while another explicitly accepts it. Dependency semantics should not be changed until the intended contract is selected. |
| Jest/Vitest combined execution | Combined gateway run conflict | Test-runner issue | `provider-gateway.test.ts` collides with Vitest/Jest matcher globals when run in the combined command; it must run in an isolated runner invocation. |
| Browser-owned automation | Not provided | Intentional limitation | Miki can only operate the supplied user tools/browser bridge; it cannot independently launch or control a private browser. |

## Changes applied during this audit

- Restored adaptive tool-schema description budgeting: 420 minimum, 8% scaling, 12,000 maximum, with unknown/NaN context returning 12,000.
- Classified unexpected replay exceptions as transient and quarantined poison messages after the configured retry ceiling.
- Added a safe no-op logger fallback for dashboard monitoring.
- Added arbitrary provider-prefixed model matching.
- Restored local/remote provider timeout defaults and local non-stream timeout behavior.
- Added clear local first-token timeout errors.
- Preserved canonical `thinking_level` while supplying provider-compatible `reasoning_effort`.
- Updated the fake smoke provider to find the latest tool result even when ledger notices follow tool messages.
- Made injected fetch clients skip live localhost connectivity probes.
- Preserved adapter `thinking_level` on the initial request so unsupported-field retry can remove it.
- Made an explicit per-request local timeout take precedence over environment defaults.

## Final retest status

- Passed focused suites: tool-schema budget 3/3; replay recovery 10/10; channel probe 15/15; browser bridge/reconciliation 6/6; model resolution 33/33; provider timeouts 14/14.
- Provider focused run after latest edits: 31/34 tests passed. Remaining failures are the adapter redaction cause-chain assertion, long-SSE timeout propagation, and the fetch-client heartbeat/first-token contract.
- Agent-core smoke: HTTP/API, tools, approvals, control, and tool disabling passed; WebSocket chat scenario failed as described above.
- The broad audit totals before the latest focused fixes were core 378/418 passing and gateway 375/403 passing. Those suites contain both confirmed product defects and test-runner/contract issues listed above.

## Remaining work required for a clean audit

1. Trace the WebSocket error event and ensure every terminal chat run emits exactly one terminal `node.run_end` event, including failed runs.
2. Repair ChatTurnRunner status/retry/cancellation/error persistence and rerun its focused suite.
3. Repair channel runtime/outbox delivery and rerun Slack/Discord/Telegram tests.
4. Repair memory-index trust/provenance/stale-rescan/tombstone/vector/FTS behavior.
5. Trace provider timeout values through the adapter runtime and make error causes safe to inspect without secrets.
6. Resolve the contradictory planner dependency expectation and isolate the provider-gateway test runner.

These remaining items are explicitly reported rather than represented as passing capabilities.
