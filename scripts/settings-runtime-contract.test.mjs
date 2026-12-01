import assert from "node:assert/strict";
import fs from "node:fs";
const read=(f)=>fs.readFileSync(f,"utf8");
const engine=read("packages/core/src/engine/agent-engine.ts");
const builtin=read("packages/core/src/engine/builtin-tools.ts");
const fileTools=read("packages/core/src/engine/file-tools.ts");
const fileRunner=read("packages/core/src/engine/file-runner.ts");
const browser=read("packages/core/src/plugins/browser/runtime.ts");
const gateway=read("packages/gateway/src/agent/agent-runtime.ts");
const runtimeSettings=read("packages/gateway/src/runtime/runtime-settings.ts");
const sessionScope=read("packages/gateway/src/channels/session-scope.ts");
// The chat turn (history query by context_id) moved to chat-turn-runner.ts; index.ts still resolves the context.
const index=read("packages/gateway/src/index.ts")+"\n"+read("packages/gateway/src/chat/chat-turn-runner.ts");
const ui=read("packages/ui/frontend/src/features/config/components/config-sections.tsx");
const agentConfig=read("config/agent.yaml");
const toolsConfig=read("config/tools.yaml");

for (const n of ["contextWindowTokens","maxCompletionTokens","maxTurns =","maxToolCalls =","fitContextWindow"]) assert.ok(engine.includes(n),n);
assert.ok(builtin.includes("root: string | (() => string)"));
assert.ok(builtin.includes("restrictToWorkspace"));
assert.ok(fileTools.includes("restrictToWorkspace"));
assert.ok(fileRunner.includes("restrictToRoot"));
assert.ok(browser.includes("setBypassRestrictions"));
for (const n of ["effectiveWorkspaceRoot","restrictToWorkspace","maxToolIterations: () => {","contextWindowTokens: () => resolveContextWindowTokens"]) assert.ok(gateway.includes(n),n);
for (const n of ["DEFAULT_MAX_TOOL_ITERATIONS = 100","DEFAULT_MAX_WALL_TIME_MS = 30 * 60 * 1000","DEFAULT_TOOL_TIMEOUT_MS = 300_000","DEFAULT_UNKNOWN_MODEL_CONTEXT_ESTIMATE_TOKENS = 32768"]) assert.ok(runtimeSettings.includes(n),n);
assert.ok(runtimeSettings.includes("resolveMaxToolIterations(defaults"));
assert.ok(runtimeSettings.includes("resolveMaxWallTimeMs(defaults"));
for (const n of ["per-channel-peer","per-channel","per-peer","global","miki-global"]) assert.ok(sessionScope.includes(n),n);
for (const n of ["context_id","WHERE context_id=?","sessionScope","resolveSessionContextId"]) assert.ok(index.includes(n),n);
assert.ok(ui.includes('label={t("pages.config.context_window")}'));
assert.ok(ui.includes('min={1024}'));
// Shipped runtime defaults must not let self-editing or permanent provider failures loop automatically.
assert.match(agentConfig, /auto_apply_optimizations:\s*false/);
assert.match(agentConfig, /behavior_learning:[\s\S]*?mode:\s*observe/);
assert.match(agentConfig, /retry_permanent_provider_errors:\s*false/);
assert.match(agentConfig, /evolution:[\s\S]*?mode:\s*observe/);
assert.match(toolsConfig, /runtime:[\s\S]*?exec:[\s\S]*?enabled:\s*false[\s\S]*?allow_remote:\s*false[\s\S]*?enable_deny_patterns:\s*true/);
console.log("settings-runtime-contract: PASS");
