# Miki audit: what was built the wrong way, and the plan

Evidence-based audit of how the agent stalls and misbehaves. Each row: what was wrong, why it is the wrong method,
the correct method, and status. "Done" means changed in this branch with a test.

| # | Wrong (evidence) | Correct method | Status |
|---|---|---|---|
| 1 | A goal run holds its execution slot for its whole life. Chat could only preempt cheap ambient decisions, so a message sent during a goal waited silently (`waiting_slot` is exempt from the stall watchdog). | Foreground work must be able to take the slot. Pause the goal gracefully (no failure, no re-plan, no attempt penalty) after `heartbeat.proactive.foreground_yield_seconds`. Long term: hold the slot per model call, not per run. | Done (yield). Per-call slots: planned |
| 2 | Lazy tool discovery started a run with **zero** tools when the schema set exceeded 40% of the context window, contradicting its own comment. Fit was judged on the uncompacted schemas, not the ones sent. | Judge fit on what is sent; pre-expose core tools (terminal, files, web, browser, skills, memory) within budget next to the discovery tool. | Done |
| 3 | Thinking: chat `auto` sent nothing; background runs never set a level. | A configured default (`agent.thinking_level`, `heartbeat.proactive.thinking_level`); providers without support drop it. | Done |
| 4 | `agent.yaml` was re-read and re-parsed on every `getAppConfig()` call (129 call sites) and **any parse error returned `{}`**, so every safety setting silently reverted to its code default while someone was editing the file. | Parse only when the file changes (mtime+size); on a bad edit keep the last configuration that loaded ("never fail open"). | Done |
| 5 | 31 of 33 `heartbeat.proactive` settings were read from raw config with scattered `?? default` and no validation. A typo (`foreground_yield_second`) or `"true"` for a boolean was ignored without a word. | A registry of known keys and types; validation warns on unknown or mistyped keys (warnings only, so no old config is rejected). | Done (warnings). Typed schema with single-source defaults: planned |
| 6 | Parallel read-only tool calls were capped at the CPU count. Reads wait on I/O, so a 1-2 vCPU VM ran every read one after another. | Default concurrency `min(8, max(4, cpus))`, still overridable. | Done |
| 7 | 19 tests failed before this work. Stale fixtures and wording had been left behind, so the safety net could not be trusted. | Tests state current behavior. 12 repaired; 7 remain and encode one open policy question (below). | Partly done |
| 8 | Rejected API key: goals keep retrying with backoff (`isTerminalGoalFailure` is only `owner_action`), while the ambient loop stops until the owner fixes it, and the old tests expect "blocked". Two rules for one situation. | Pick one rule and apply it to goals, ambient and engine fallback. | **Needs your decision** |
| 9 | Tool selection is an extra LLM call that can itself fail. | Deterministic retrieval (lexical + embeddings) with the LLM only as a tie-breaker. | Planned |
| 10 | `autonomous-supervisor.ts` 4134 lines, `index.ts` 3550, `agent-runtime.ts` 3431, `agent-engine.ts` 2735. Closures that size cannot be tested in parts. | Split by responsibility behind parity tests (already listed as DEFERRED in TODO.md). | Planned |
| 11 | A foreground chat that needs the browser/computer session while a goal holds it waits with no deadline. | Same yield for the shared interactive lock, with the phase set while waiting. | Planned |
| 12 | Schema default `security.system_access` is `"full"` while the shipped yaml says `workspace_only`; combined with #4 a broken YAML meant full access. | #4 removes the failure mode. Decide whether the default itself should be restrictive. | Mitigated |
