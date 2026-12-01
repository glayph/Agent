# Miki Repository Audit, Verification ও Remediation Prompt

তুমি Claude Code। তোমার কাজ হলো এই repository-র `gateway`, `sdk`, `plugins`, `tools`, `skills` এবং `providers`/`Provider`-সম্পর্কিত architecture ও runtime implementation **প্রথমে source code থেকে যাচাই করা, তারপর প্রমাণিত সমস্যাগুলো সমাধান করা**। নিচের audit notes-কে requirements ও investigation checklist হিসেবে ধরবে, সত্যের চূড়ান্ত উৎস হিসেবে নয়। কোনো claim শুধু এখানে লেখা আছে বলে সত্য ধরে code পরিবর্তন করবে না।

## 0. মূল লক্ষ্য

Miki-কে একটি নির্ভরযোগ্য, নিরাপদ, maintainable autonomous local-first agent হিসেবে উন্নত করো। অপ্রয়োজনীয় registry, wrapper, duplicated client, retry layer ও dead configuration কমাও; কিন্তু কাজ করা feature, backward compatibility, local-model support, streaming, tool execution, memory, skill loading বা autonomy ভেঙে সরলীকরণ করবে না।

এই কাজের অগ্রাধিকার:

1. বাস্তব security vulnerability ও অনিচ্ছাকৃত data egress বন্ধ করা।
2. Retry, timeout, model routing, approval ও context-window আচরণ সঠিক করা।
3. Plugin/skill/tool execution-কে বাস্তব policy boundary-র মধ্যে আনা।
4. Provider ও registry duplication কমানো, তবে call graph ও contract বুঝে।
5. Gateway/config/memory/skills architecture ধাপে ধাপে সরল করা।
6. 100k+ context-সহ local LLM-এ দীর্ঘ prompt, streaming, KV prefix cache ও tool calling নির্ভরযোগ্য করা।

## 1. কঠোর কাজের নিয়ম

- প্রথমে repository root-এর `AGENTS.md`, `CLAUDE.md` বা সমতুল্য instruction file, `README.md`, `package.json`, workspace manifests, tsconfig, build/test scripts, architecture tests, relevant config এবং সংশ্লিষ্ট tests পড়ো। কোনো নির্দেশনা থাকলে তা মানো।
- আগে source tree, imports, exports, runtime composition, call sites, configuration readers, tests এবং actual execution paths trace করো। শুধু filename বা `rg` hit দেখে সিদ্ধান্ত নিও না।
- প্রতিটি audit claim-এর জন্য **বর্তমান source path + সঠিক line range + call-site/test evidence** সংগ্রহ করো। Line number পরিবর্তিত হলে নতুন line number ব্যবহার করবে।
- প্রতিটি claim-কে এই status-এর একটিতে শ্রেণিবদ্ধ করো: `CONFIRMED`, `PARTIAL`, `FALSE`, `CONTEXT-DEPENDENT`, `NOT FOUND`। ভুল/অসম্পূর্ণ claim-ও report-এ থাকবে, তবে তা bug হিসেবে “fix” করবে না।
- কোনো security control সরানোর আগে তার threat model, caller, compatibility এবং tests বোঝো। “Simpler” করার নামে security boundary দুর্বল করবে না।
- একবারে বড় rewrite করবে না। আগে baseline test/build, তারপর ছোট cohesive change, প্রতিটি ধাপে focused test।
- Existing local data, SQLite database, vault, model configuration, installed skills, user config ও workspace data কখনো মুছবে না। Migration প্রয়োজন হলে versioned migration, backup, rollback এবং old-data preservation যোগ করো।
- API key, password, token, vault content বা ব্যক্তিগত data log/test snapshot/report-এ লিখবে না। Test-এ synthetic secret ব্যবহার করবে।
- কোনো secret plaintext-এ ফেরত দেওয়া বা network-এ পাঠানোর behavior থাকলে auth, CSRF/origin, SSRF, cache-control এবং caller authorization একসঙ্গে যাচাই করো।
- External plugin/skill code-কে trusted ধরে নিও না। Regex scan-কে sandbox বা security boundary বলে দাবি করবে না।
- OS-specific sandbox না থাকলে silent unsafe fallback নয়; explicit policy অনুযায়ী deny/ask/trusted exception হবে।
- User-এর সম্মতি ছাড়া local model failure-এ cloud provider-এ prompt বা conversation পাঠানো যাবে না।
- কোনো requirement বাস্তবে অসম্ভব বা platform-এ unsupported হলে তা report-এ স্পষ্ট বলবে; fake success বা metadata-only status-কে working feature হিসেবে দেখাবে না।
- Unrelated UI, branding, product feature বা package version পরিবর্তন করবে না।

## 2. Stage 0 — Baseline ও repository map

কোনো implementation শুরু করার আগে:

1. Project-এর package manager ও supported Node/runtime versions শনাক্ত করো। Lockfile অনুযায়ী dependency install state যাচাই করো; অকারণে lockfile regenerate করবে না।
2. Relevant packages, directories এবং entrypoints-এর map তৈরি করো: gateway, core/engine, provider SDK, plugin contract runtime, tools, skills, memory, local llama runtime, frontend config/settings।
3. `npm run build`, architecture tests এবং সংশ্লিষ্ট focused tests-এর বর্তমান ফলাফল record করো। Environment বা native dependency না থাকলে সেটিকে code failure বলে ভুল রিপোর্ট করবে না।
4. Existing warnings/failures এবং নতুন পরিবর্তনে সৃষ্ট failures আলাদা করো।
5. `REPORT.md`, `PLAN.md`, `TODO.md` তৈরি করো। প্রথমে শুধু audit ও implementation plan লিখবে; তারপর implementation শুরু করবে। কাজের সময় TODO status আপডেট করবে।

## 3. Stage 1 — আগের audit-এর প্রতিটি দাবি যাচাই

নিচের প্রতিটি item audit করো। Status, exact source evidence, runtime effect, test evidence, severity এবং fix/no-fix recommendation লিখবে। একাধিক item একই root cause-এ পড়লে তা দেখাবে।

### 3.1 Provider ও Provider SDK

- **P1:** `ProviderRegistry` → `ProviderPluginRegistry` → `openAICompatibleAdapter` wrapper chain সত্যিই redundant কি না। `adapterFor(_provider)`-এর argument উপেক্ষা করে কি না এবং সব provider-এ একই adapter ফেরত দেওয়া সঠিক কি না যাচাই করো।
- **P2:** `openai-compatible-adapter.ts` ও `llm-client.ts` একই দায়িত্ব পালন করে কি না, stream parsing, timeout, error mapping, retries, tool calls ও provider-specific behavior কোথায় duplicate। `contracts.ts`-এ OpenAI SDK type import বাস্তব dependency leak কি না যাচাই করো।
- **P3:** `complete()` বা equivalent hot path-এ প্রতিটি request-এ `plugin.catalog()` call হয় কি না। Catalog fetch-এর side effect, latency ও cache behavior যাচাই করো।
- **P4:** Provider `baseUrl`-এর manifest default, catalog URL, model config ও environment precedence trace করে একটিমাত্র documented resolution rule নির্ধারণ করো।
- **P5:** Remote model-এর `isModelReady()` সবসময় `true` কি না। এটি design contract হিসেবে lightweight resolution/reachability check, নাকি misleading health result—call sites ও tests দিয়ে বিচার করো। Credential validation যেন ভুল layer-এ না যায়।
- **P6:** Model ID prefix matching collision, ambiguous provider match, `local` prefix/alias ambiguity এবং model resolution order পরীক্ষা করো। ভুল provider routing ঠেকাও।
- **P7:** Hard-coded Miki version fallback (`1.3.15` বা অন্য version string) আছে কি না; package/runtime version source consistent করো।
- **P8:** `loadExternalPlugins()` কেন `metadata_only` status দেয়, এটি security decision নাকি unfinished behavior—যাচাই করো। Security review ছাড়া external plugin-কে in-process execution-এ enable করবে না।
- **P9:** Model router-এ `maxAttempts = Infinity` বা unbounded fallback chain সত্যিই আছে কি না। সর্বোচ্চ attempt, circular fallback, duplicate model ও global budget নিশ্চিত করো।
- **P10:** `retryPermanentFailures: true`-এর প্রকৃত semantics যাচাই করো। এটি 401/403/402/billing retry করে কি না, 400/404/unknown-model বাদ দেয় কি না, এবং finite retry budget আছে কি না। Comment, classifier, engine call sites ও tests মিলিয়ে সিদ্ধান্ত নাও।

### 3.2 Gateway ও Agent Runtime

- **G1:** `packages/gateway/src/index.ts`-এর route/table count এবং `agent-runtime.ts` closure/monolith size মেপে দেখো। Route, service, composition, database initialization ও migration-এর actual boundaries শনাক্ত করো। Audit-এর line/count estimate ভুল হলে সংশোধন করো।
- **G2:** Gateway-র raw `fetch` provider call (বিশেষ করে `completeWithProviderResult` বা equivalent)-এর timeout, streaming, `tool_choice`, error normalization ও local model আচরণ provider client-এর সঙ্গে তুলনা করো। এটি 30-second fixed timeout-এ local prefill ভাঙে কি না বাস্তব code path দিয়ে যাচাই করো।
- **G3:** এক model call-এ engine retry, provider retry, credential rotation, model fallback, catalog fallback, circuit breaker, replay ও autonomy relaunch কীভাবে stack হয় তা trace করো। প্রতিটি request/run-এর জন্য bounded attempt budget তৈরি করো; একই failure বারবার retry যেন না হয়।
- **G4:** `resolveMaxToolIterations`, wall-time ও inactivity timeout সত্যিই config/env ignore করে কি না; UI/config schema-তে সংশ্লিষ্ট settings আছে কি না; watchdog বাস্তবে active কি না যাচাই করো। Unlimited autonomy ইচ্ছাকৃত feature হলে তা explicit ও observable করো। User-এর setting থাকলে তা হয় কার্যকর করো, নয় UI/schema/docs থেকে সরাও। নিরাপদ, যুক্তিসঙ্গত default এবং explicit cancellation রাখতে হবে।
- **G5:** Local primary failure-এর পর cloud candidates স্বয়ংক্রিয়ভাবে fallback-এ যুক্ত হয় কি না। Default behavior হবে local-only failure report; cloud egress কেবল user-এর explicit opt-in এবং দৃশ্যমান per-run consent/policy থাকলে। Existing user settings migration করো, silently cloud fallback চালু রেখো না।
- **G6:** Model selection-এর source of truth কোথায়: SQLite model config/catalog, `agent.yaml`, environment, router lanes/roles, legacy `fallback_models` ইত্যাদি। সব জায়গার precedence map করো। একটিমাত্র authoritative runtime model config রাখো; legacy config থাকলে migration/compatibility layer দিয়ে রূপান্তর করো। `isLocal`-এর একটিমাত্র reliable resolver ব্যবহার করো।
- **G7:** `getAppConfig()` কতবার YAML read/merge/vault hydrate করে তা call-count/profiling বা call graph দিয়ে যাচাই করো। Safe cache ও explicit invalidation যোগ করো। Secret rotation/config writes-এর পরে stale secret ব্যবহার যেন না হয়।
- **G8:** `GlobalResourceArbiter` 150ms-এ SQLite write transaction poll করে কি না এবং এটি single-process owner assumption-এ প্রয়োজনীয় কি না যাচাই করো। In-process mutex-এ নামানোর আগে multi-process, crash recovery, lease ownership ও cross-process deployment support পরীক্ষা করো।
- **G9:** Memory subsystem-এর stores/index/governance services-এর responsibility ও source of truth map করো। O(N) search এবং per-chunk query সত্যি কি না benchmark করো। Data loss ছাড়া duplicate abstraction একীভূত করো; index, migration ও retrieval quality test রাখো।
- **G10:** REST CSRF/Origin protection, authentication middleware, local-request/DNS-rebinding checks এবং model-test routes trace করো। `/api/models/test-inline` বা equivalent route user-supplied `api_base`-এ stored API key পাঠাতে পারে কি না যাচাই করো। Authenticated হলেও SSRF, private/link-local/metadata address, redirects, DNS rebinding, scheme restrictions এবং secret forwarding guard করো। `/api/models/:index/secret`-এর মতো secret-return route owner-only, no-store এবং same-origin protections-সহ আছে কি না নিশ্চিত করো।
- **G11:** Session token generation, storage, expiry, renewal, logout, cleanup ও default session timeout পরীক্ষা করো। Unlimited expiry যদি default হয়, secure finite expiry default করো; owner-configured “never expire” থাকলে তা স্পষ্ট, নিরাপদ ও test-covered opt-in হবে। Tokens hashed-at-rest করা সম্ভব হলে migration-সহ করো; session invalidation/revocation নিশ্চিত করো।

### 3.3 SDK / Plugin Contracts / Plugs

- **S1:** `config/tools.yaml`-এর `plugin_contracts` default-এ `allow_undeclared_permissions`, `allowed_permissions: ["*"]`, `require_os_sandbox` ও `allow_unsafe_host_execution` কীভাবে policy evaluator-এ প্রভাব ফেলে যাচাই করো। Wildcard/unsafe execution default বন্ধ করো। Default হবে least privilege/deny; প্রতিটি plugin-এর জন্য প্রয়োজনীয় permission explicitly declare ও owner approve করবে। Existing trusted plugin compatibility নিরাপদ migration path-এ রাখো।
- **S2:** `plugin-contract-runtime.ts`-এর Linux `unshare` launcher-এর actual namespaces, mount behavior, filesystem isolation, network isolation, pivot/root/chroot behavior এবং Windows/macOS fallback পরীক্ষা করো। `unshare` উপস্থিত থাকলেই পূর্ণ filesystem sandbox দাবি করবে না। বাস্তব OS sandbox না থাকলে untrusted plugin execution block করো বা documented, explicit trusted-owner exception ব্যবহার করো। Linux, Windows ও macOS-এর capability matrix লিখো।
- **S3:** Entrypoint capability scan যদি regex/source scan হয়, তা security mechanism হিসেবে ব্যবহার কোরো না। এটি advisory lint হলে নাম ও UI-তে advisory বলো; runtime permissions ও OS boundary দিয়ে enforcement করো। Obfuscation বা dynamic import-কে “scan passed” বলে নিরাপদ ধরে নিও না।
- **S4:** `packages/core/src/plugins/sdk` এবং provider-specific SDK-এর production import/call graph বের করো। কোন registry বাস্তবে built-in capability registry, gateway, provider gateway বা tests ব্যবহার করে তা যাচাই না করে dead code হিসেবে delete করবে না। প্রয়োজনমতো পৃথক domain contract রাখো; অপ্রয়োজনীয় duplicate abstractions একীভূত করো।
- **S5:** `plugin-marketplace-readiness.ts`-এর readiness model বাস্তব marketplace/installer/execution behavior-এ ব্যবহৃত কি না যাচাই করো। Metadata-only plugin-কে executable/ready হিসেবে দেখানো যাবে না। Marketplace নেই অথচ marketplace scoring/readiness complexity থাকলে তা বাদ বা সহজ করো, তবে audit, policy validation ও status accuracy বজায় রাখো।
- **S6:** Runtime status enum, built-in plugin count, `partial/config_only/unsupported` states এবং `staticHealth`-এর অর্থ পরীক্ষা করো। Fake “healthy” state বাদ দাও। UI/API-তে `enabled`, `available`, `health`, `reason`-এর বাস্তব ও পৃথক semantics নির্ধারণ করো।
- **S7:** Plugin child environment-এ `Miki_*` বনাম `MIKI_*` spelling/case mismatch আছে কি না এবং plugin contract/documentation কোন নাম বলে তা যাচাই করে একক consistent env names করো। Existing plugin compatibility প্রয়োজন হলে temporary aliases ও deprecation দাও।
- **S8:** Child process environment সম্পূর্ণ `process.env` পায় কি না পরীক্ষা করো। Allowlist না থাকলে secrets বাদ দিয়ে explicit env pass-through only করো। বর্তমান source-এ allowlist থাকলে সেটি বজায় রাখো এবং regression test যোগ করো; report-এ ভুল claim সংশোধন করো।

### 3.4 Tools

- **T1:** `terminal-tool.ts`-এর `approvalMode = () => "auto"` এবং destructive tool-এর approval getter trace করো। Destructive command/tool কখনো নীরবে auto-approve হবে না। Unified approval policy ও real confirmation flow যোগ করো।
- **T2:** Safe-mode regex deny patterns, default config, command parsing, shell invocation ও bypass test করো। Regex blocklist-কে security boundary হিসেবে গণ্য করবে না। High-risk operation policy + explicit approval + isolated execution দিয়ে নিয়ন্ত্রণ করো।
- **T3:** `config/tools.yaml`-এর `permissions:` বা execution policy block-এর প্রতিটি key-এর consumer খুঁজে বের করো। Consumer না থাকলে setting বাস্তবায়ন করো অথবা dead setting removal/migration করো।
- **T4:** Tool approval layers, precedence, `autoApproveAll`, hard-block এবং allow/deny rules inventory করো। একক, auditable policy resolver রাখো। `block` যেন global bypass দিয়ে অকার্যকর না হয়।
- **T5:** Gateway tool files re-export shim হলে import graph যাচাই করে প্রয়োজনীয় public API বজায় রেখে duplication কমাও।
- **T6:** Tool schema discovery/truncation এবং description character limit পরীক্ষা করো। Model context budget ও token count অনুযায়ী schema compact করো; 100k+ context থাকলেও tool schema অযথা 420 characters-এ truncate হবে না। Tool discovery এবং final execution schema যেন একই contract-এর consistent representation হয়।
- **T7:** Terminal timeout-এর code, comments, config ও UI-র পার্থক্য এক করো। Foreground/background process, terminal polling slice, actual command deadline এবং tool-call timeout আলাদা করে নাম দাও। 0-এর অর্থ সব জায়গায় consistent করো।

### 3.5 Skills

- **K1:** `skill_install`/installer URL handling, archive extraction, checksum/signature, provenance, redirects ও `force` behavior পরীক্ষা করো। Untrusted URL থেকে skill install default-এ নিষিদ্ধ বা explicit owner approval-নির্ভর করো। SHA-256 checksum trusted source থেকে supplied/confirmed হলে verify করো; signature না থাকলে authenticity verified বলে দাবি করবে না। `force` কোনো security block bypass করবে না। Zip-slip, symlink escape, archive bomb এবং path traversal test যোগ করো।
- **K2:** Malware regex scan কতগুলো rule ব্যবহার করে এবং কী ধরতে পারে যাচাই করো। এটি heuristic warning মাত্র; malware-free certification নয়। False positive/negative UI messaging ঠিক করো। নিরাপত্তা runtime sandbox/permissions-এ enforce করো।
- **K3:** Skill scripts host-এ execute হয় কি না, working directory, environment, network, filesystem ও secret exposure পরীক্ষা করো। Untrusted skill script default-এ execute হবে না; sandbox না থাকলে deny/ask policy। Owner-approved skill হলেও credentials-by-default pass করবে না।
- **K4:** `manager/` এবং `installer/` skill system, extractor, registry ও `plugin-bridge.ts` call graph তুলনা করো। একটি canonical installed-skill format/store/installer বেছে নাও; প্রয়োজনীয় compatibility adapter রাখো। Existing installed skills migrate না করে delete করবে না।
- **K5:** Skill catalog-এর size, embedded templates/binaries, instruction payload এবং startup cost মাপো। Metadata summary ছোট রাখো; বড় reference/template demand অনুযায়ী load করো। Asset দরকারি হলে শুধু বড় বলে মুছবে না।
- **K6:** Prompt catalog limit, `skill_read` truncation এবং বড় `SKILL.md`-এর behavior পরীক্ষা করো। Silent truncation বন্ধ করো; token-budget-aware loading, explicit truncation warning এবং `references/`/on-demand sections সমর্থন করো।

## 4. Stage 2 — Security remediation (প্রথম implementation batch)

শুধু source দ্বারা CONFIRMED/প্রমাণিত risk-এ নিচের পরিবর্তন করো। প্রতিটি change-এর আগে ও পরে tests রাখো।

### 4.1 Plugin, skill ও script execution

- Default permissions least-privilege: no undeclared permissions, no wildcard grants, no implicit shell/network/secrets/filesystem-write permission।
- `allow_unsafe_host_execution` default false। এটিকে global broad bypass হিসেবে ব্যবহার করতে দেবে না; trusted local plugin-এর জন্য explicit per-plugin owner approval, visible warning এবং audit log প্রয়োজন।
- OS sandbox feature detection বাস্তব capability report করবে; `unshare` থাকা মানেই filesystem isolation নয়। Platform অনুযায়ী enforced/limited/unsupported state দাও। Unsupported platform-এ untrusted plugin execution deny/ask; silently host execution নয়।
- Plugin/skill child process-এর environment allowlist করো। Secret প্রয়োজন হলে secret manager থেকে specific, short-lived, scope-limited grant পাবে; পুরো parent environment নয়।
- Network access default deny; user অনুমোদন করলে domain/endpoint scope দাও। Filesystem write কেবল approved workspace path-এ। Symlink/path traversal এড়াও।
- Audit log-এ plugin/skill ID, requested permission, owner decision, sandbox capability, execution result থাকবে; কোনো secret value থাকবে না।
- Regex scanning advisory হবে, permission enforcement নয়।

### 4.2 Tool approval ও terminal

একটি policy model ব্যবহার করো:

- `auto`: কেবল policy অনুযায়ী low-risk/explicitly allowed action।
- `ask`: user confirmation ছাড়া execute নয়।
- `block`: কোনো override ছাড়া execute নিষিদ্ধ।

Dangerous/destructive operation-কে অন্তত `ask` করো; security-critical deny-list-কে `block` করো। `autoApproveAll` কখনো `block` override করবে না। Tool schema risk metadata এবং approval decision-এর মধ্যে mismatch test করো। User approval flow unavailable হলে safe failure হবে, auto fallback নয়।

### 4.3 Local-to-cloud data egress

- Local provider failure-এ cloud fallback default বন্ধ।
- Cloud fallback config explicit opt-in; per-agent/per-run policy inspectable হবে। Sensitive conversation data cloud-এ যাবে কি না user-এর কাছে স্পষ্ট থাকবে।
- Retry বা replay path যেন local failure-কে bypass করে cloud-এ না পাঠায়। সব fallback origin এক জায়গায় enforce করো।
- Audit log-এ provider transition লিখবে, prompt বা secret নয়।

### 4.4 Gateway HTTP security / model endpoint test

- সমস্ত state-changing REST route auth middleware-এর পেছনে আছে কি না যাচাই করো। Bootstrap/login/webhook exceptions স্পষ্ট allowlist হবে।
- Browser-originated authenticated mutation-এর জন্য robust Origin/Host বা CSRF protection যোগ করো; CORS alone-কে CSRF protection মনে করবে না। Existing local-request/DNS-rebinding safeguards নষ্ট করবে না। Non-browser local CLI/API client-এর documented compatibility বজায় রাখো।
- Caller-supplied `api_base`-এ stored key পাঠানোর আগে URL scheme/host/port validate করো। HTTPS default; HTTP কেবল explicit loopback/local provider configuration-এ। Redirect follow করলে credentials অন্য origin-এ পাঠানো নিষিদ্ধ। Private/link-local/cloud metadata endpoints block করো, local-model exception narrowly scoped রাখো। DNS rebinding ও IPv4/IPv6 representations বিবেচনা করো।
- Model secret-return route owner-only, no-store, no-referrer এবং origin-safe রাখো। Public list/model API-তে key value কখনো থাকবে না।
- Session expiry finite default; configurable no-expiry থাকলে explicit owner opt-in। Logout/revoke/expiry cleanup test করো। Token-at-rest hashing সম্ভব হলে migration path-সহ করো।

## 5. Stage 3 — Correctness: retry, timeout, routing ও context

### 5.1 একক bounded retry budget

- কোন layer retry করে তা inventory করে একক policy owner নির্ধারণ করো; নিচের layer retry করলে upper layer-এর remaining budget decrement হবে।
- Default finite per-request/per-turn/per-run budget। Exponential backoff + jitter, `Retry-After`, cancellation signal ও total deadline মানবে।
- Bad request/schema validation/unsupported parameter/unknown model/invalid URL/permission denial-এর মতো deterministic error retry করবে না।
- 401/403/402 বা quota retry default-এ বন্ধ রাখো; owner-এর explicit “keep retrying after credential/billing fix” policy থাকলে কেবল bounded, slow cadence-এ retry করা যাবে। Source comment ও runtime policy একই কথা বলবে।
- Credential rotation কেবল configured alternate credential থাকলে; একই invalid credential বারবার ব্যবহার নয়। Model fallback ও credential fallback আলাদা করে count করো।
- Circuit breaker, replay ও autonomy restart একই failed request অনন্তবার পুনরায় চালাতে পারবে না। Cancellation final হবে।

### 5.2 Provider client consolidation

- এক canonical provider transport/client target করো, তবে আগে `llm-client.ts`, `openai-compatible-adapter.ts` এবং gateway raw fetch-এর capabilities তুলনা করো।
- Consolidation-এ streaming delta, function/tool calls, provider-specific request fields, Gemini/model ID normalization, local prefill/idle timeouts, abort/cancel, error categories, model listing ও health checks হারাবে না।
- `contracts.ts` যেন vendor-specific type import এড়িয়ে internal provider-neutral message type ব্যবহার করতে পারে—তবে migration-এ public contract break হলে compatibility adapter দাও।
- Gateway route/service provider request সরাসরি `fetch` না করে shared provider boundary ব্যবহার করবে।
- Request timeout local/remote আলাদা এবং dynamic হতে পারে; সব provider-কে এক fixed 30s-এ নামিয়ে আনবে না।

### 5.3 Model source of truth

- Existing SQLite schema/model config বাস্তবে কী তা যাচাই করো। Audit-এ `models` table বলা হলেও repository-তে `model_configs`/`model_catalogs` থাকতে পারে; যাচাই ছাড়া নতুন duplicate `models` table বানাবে না।
- Runtime-এর active model, provider, base URL, credential reference, locality, enabled flag, fallback ও context configuration-এর authoritative source নির্ধারণ করো।
- Environment variables প্রথম-run seed বা explicit override হিসেবে থাকবে; পরবর্তী runtime-এর stored state ও UI precedence documented হবে।
- `agent.yaml`, legacy `fallback_models`, router lanes ও existing SQLite records safely migrate/normalize করো। Duplicate model IDs/provider aliases-এর test লিখো।
- Locality manifest/runtime facts থেকে resolver করবে; পাঁচটি আলাদা `isLocal` regex/heuristic নয়।

### 5.4 Local LLM 100k+ context

- llama-server-এর actual `/props` বা equivalent runtime response থেকে `n_ctx` এবং per-slot context পড়ো। Server-reported context না থাকলে explicit configured `context_size`/`parallel` দিয়ে conservative estimate করো।
- `--parallel` slot count context ভাগ করছে কি না actual server semantics দিয়ে নিশ্চিত করো। User-এর 128k context-এ parallel=4 হলে request-এর usable context ~32k কি না test/measure করো। Parallel behavior-কে hard-code নয়, config/real response-ভিত্তিক করো।
- Local runtime server launch-এ `--ctx-size`/context config সত্যিই pass হচ্ছে কি না trace করো। Flash attention ও KV cache quantization optional capability হিসেবে দেখাও; সব backend/build-এ supported ধরে নিও না।
- Token budget manager, gateway context resolver, local `/props`, prompt assembler ও model manifest যেন একই effective per-request context value ব্যবহার করে। কোনো hard-coded 128k/16k/4k override গোপনে প্রাধান্য পাবে না।
- First-token timeout prompt length ও measured prefill rate অনুযায়ী scale করো। 100k prompt-এ 100 tokens/sec prefill হলে ~1000 seconds লাগতে পারে; 900s cap অপর্যাপ্ত হতে পারে। তবে timeout সম্পূর্ণ বাদ দেবে না: connect timeout, progress/idle timeout এবং configurable generous hard cap পৃথক করো। Server alive হলেও legitimate slow prefill কেটে যাবে না, আবার dead server অনন্তকাল hang করবে না।
- Local streaming, cancellation এবং first-token timeout-এর জন্য deterministic tests/fake clock/fake stream লিখো।
- History compaction-এর deadline local model-এর measured speed অনুযায়ী configurable করো; 20s fixed deadline slow summarizer-কে false failure দেবে কি না যাচাই করো।
- Prompt prefix cache রক্ষায় stable system prompt + stable history order বজায় রাখো। Per-turn পরিবর্তনশীল memory/feedback/tool hints যেন সম্ভব হলে শেষে থাকে; semantics ও security context বদলাবে না। llama.cpp KV cache বাস্তবে reuse করছে কি না logs/benchmark দিয়ে যাচাই করো।
- Extra LLM call (`plan`, `preActionUpdates`, `verifyActions`, compaction, graph extraction) per-run count মাপো। Local-fast profile-এ optional non-critical call বন্ধ/কমাও; correctness বা safety validation বাদ দেবে না।
- `message_history_limit`, `max_context_chars`, memory budget ও output reserve model context-এর অনুপাতে configurable করো; শুধু fixed 20/32000/6000 ধরে নিও না। User-configured explicit values সম্মান করো।
- Native tool calling দুর্বল model-এর জন্য text-based tool-call parse/repair fallback প্রয়োজন কি না যাচাই করো। থাকলে constrained parser, JSON schema validation, no-execution-before-validation, retry limit ও malicious-output tests দাও।

## 6. Stage 4 — Architecture simplification

Security ও correctness tests pass করার পর নিচের simplification করো। প্রতিটি পরিবর্তনের আগে imports/callers/public API/tests inventory করো।

### 6.1 Tool registry

একটি canonical runtime tool contract রাখার লক্ষ্য:

`Tool = { name, description, schema, risk, permissions, run }`

Built-in tools, MCP bridge ও skill-provided executable tools এই contract-এ adapt হতে পারে। তবে Skills-এর Markdown instruction store এবং Provider registry-কে জোর করে একই registry-তে ঢোকাবে না; তাদের domain-specific lifecycle আলাদা হলে তা বজায় রাখো। `PluginRegistry`, `ProviderPluginRegistry`, `SkillStore` ও MCP-এর কোন অংশ সত্যিই duplicate তা evidence দিয়ে চিহ্নিত করো।

### 6.2 Provider boundary

একটি provider interface-এর লক্ষ্য:

- `complete(request)` / streaming response
- `listModels()`
- `health()` বা `testConnection()`
- cancellation, timeout ও structured error

এক canonical transport-এর ওপর built-in provider adapter রাখো। সব provider একই endpoint/parameters ব্যবহার করে ধরে নেবে না। Metadata-only external plugins-এর জন্য security-approved execution contract না থাকলে তা metadata-only-ই থাকবে এবং UI-তে সৎভাবে দেখাবে।

### 6.3 Skill store

একটি canonical installed directory/manifest/registry/extractor নির্ধারণ করো। `manager` ও `installer` একীভূত করলে migration/rollback রাখো। Skill metadata ছোট, instructions on-demand, references demand-load এবং binaries/templates separate assets হবে। Skill version/provenance/checksum metadata রক্ষা করো।

### 6.4 Gateway decomposition

- `index.ts`-এর route groups পৃথক router module-এ এবং business logic পৃথক service-এ সরাও।
- Composition root dependency wiring করবে; route module-এ global mutable singleton/hidden initialization কমাও।
- Database schema initialization-কে versioned migration runner-এ নাও। Existing `CREATE TABLE IF NOT EXISTS`-ভিত্তিক startup যেন migration history-র বিকল্প না থাকে।
- একসঙ্গে সব route rewrite করবে না। Route-by-route extraction, parity tests ও endpoint contract tests করো।
- `agent-runtime.ts`-এর giant closure থেকে responsibilities পৃথক করো: model resolution/fallback, tool execution/policy, run lifecycle/retry, autonomy hooks, memory/context assembly। Dependency injection ও testability বজায় রাখো।

### 6.5 Config এবং memory

- Config read cache যোগ করো, তবে config writes, filesystem change, vault updates, model settings change এবং environment reload-এর জন্য deterministic invalidation রাখো। Secret plaintext cache/log dump করবে না।
- Memory system-এর canonical write/read source, indexing, governance ও persistence path নির্ধারণ করো। Duplicate service বাদ দিলে legacy data migration ও retrieval parity test আবশ্যক।
- `GlobalResourceArbiter` mutex-এ নামানোর আগে supported multi-process mode আছে কি না সিদ্ধান্ত নাও। Multiple gateway process সমর্থিত হলে cross-process lock/lease প্রয়োজন; single-process mode হলে in-process primitive ব্যবহার করা যেতে পারে।

## 7. Stage 5 — Verification ও acceptance criteria

প্রতিটি implementation batch শেষে সংশ্লিষ্ট tests চালাও। কাজ শেষ হওয়ার আগে:

1. `REPORT.md`-এ প্রতিটি P1–P10, G1–G11, S1–S8, T1–T7, K1–K6 এবং local-LLM claim-এর verdict, evidence, impact ও outcome থাকবে। ভুল audit statement-ও explicitly corrected হবে।
2. `PLAN.md`-এ architecture decision, dependency order, migration plan ও deferred item থাকবে।
3. `TODO.md`-এ সব task `DONE`, `NOT APPLICABLE`, `DEFERRED` বা `BLOCKED` হিসেবে চিহ্নিত হবে; অসমাপ্ত কাজকে completed দেখাবে না।
4. Security tests: plugin permission default-deny, sandbox unsupported-platform behavior, env allowlist, skill archive traversal, terminal approval, cloud fallback opt-in, CSRF/origin, SSRF/private IP/redirect, session expiry/revocation, secret masking।
5. Correctness tests: retry classification/budgets, fallback loops, provider errors, stream cancellation, local slow prefill, context per-slot calculation, config invalidation এবং model precedence।
6. Architecture tests: duplicate registry/client removal বা adapter boundary, gateway route parity, migration versioning, skill storage compatibility।
7. Existing tests/build-এর relevant suites pass করবে। সব test চালানো সম্ভব না হলে exact command, environment blocker এবং remaining risk লিখবে।
8. TypeScript build/typecheck, lint (যদি configured থাকে), focused unit tests, integration tests ও final full build run করো। Test skip/disable করে pass দেখাবে না।
9. নতুন dependencies যোগ করার আগে standard library/existing package দিয়ে সম্ভব কি না বিবেচনা করো। Unnecessary dependency/large framework নয়।
10. No secrets, user data, local database, installed models বা workspace artifacts altered/deleted হয়েছে—এটি যাচাই করো।
11. Final response-এ কী কী বদলেছে, কোন audit claim ভুল ছিল, tests-এর exact result, migration/compatibility note এবং deferred issues সংক্ষেপে জানাও।

## 8. বিশেষভাবে যাচাই করতে হবে এমন সম্ভাব্য audit correction

ZIP snapshot-এ প্রাথমিক source inspection-এ নিচের তথ্য পাওয়া গেছে। Implementation-এর আগে বর্তমান checkout-এ আবার যাচাই করবে:

- `packages/gateway/src/index.ts` প্রায় 3,477 lines; সেখানে সরাসরি `app.get/post/put/patch/delete` declaration প্রায় 83টি এবং `CREATE TABLE` occurrence 12টি। অতএব “95 routes, 46 CREATE TABLE” সংখ্যাগুলো নিশ্চিত নয় এবং সম্ভবত ভুল scope/count। অন্য file-এ schema statement থাকলে migration inventory-তে অন্তর্ভুক্ত করবে।
- `packages/gateway/src/agent/agent-runtime.ts` প্রায় 3,411 lines; “প্রায় 2,850 lines” estimate এই snapshot-এ মেলে না।
- `packages/core/src/plugins/plugin-contract-runtime.ts` প্রায় 1,123 lines এবং `plugin-marketplace-readiness.ts` প্রায় 751 lines; একত্রে প্রায় 1,874 lines।
- `packages/core/src/engine/retry-policy.ts`-এ retry ceilings finite: default per-turn 3, per-run 10। `retryPermanentFailures: true` default-এ 401/403 এবং 402/insufficient quota retry করার documented policy; comment অনুযায়ী bad request/unknown model retry করার জন্য নয়। তাই “400/401/403/404 সব retry হয়” claim সরাসরি সত্য ধরে নেবে না। তবে credential/billing retry-এর safety ও user-configurability আলাদা করে মূল্যায়ন করবে।
- `ProviderRegistry.isModelReady()` remote provider-এর ক্ষেত্রে `{ available: true }` ফেরায়, কিন্তু code comment-এ এটিকে lightweight probe এবং credential validation-কে completion path-এর দায়িত্ব বলা হয়েছে। এটি intentional contract নাকি misleading health semantics তা call-site ধরে যাচাই করবে।
- Plugin environment builder `PATH`, `HOME`, `TEMP` ইত্যাদি allowlisted environment variable এবং কিছু Miki metadata pass করে; পুরো `process.env` copy করে না। তবে `Miki_*` বনাম `MIKI_*` case mismatch-এর claim যাচাই করা দরকার।
- Core `PluginRegistry` কেবল dead test code নয়: built-in capability registry `builtin-plugin-catalog.ts`-এ তৈরি হয় এবং production code import path আছে। Dead-code deletion-এর আগে complete import graph trace করবে।
- Local model context lookup-এ llama runtime-এর `/props`-reported per-slot context এবং configured `context_size / parallel` fallback-এর code path আছে; gateway runtime settings `getLocalModelContextTokens()` consume করে। তাই “/props একেবারেই ব্যবহৃত হয় না” claim সত্য নয়। Engine-এর সব prompt-budget path একই value ব্যবহার করছে কি না যাচাই করবে।
- `resolveMaxToolIterations`, wall-time ও inactivity limit ইচ্ছাকৃতভাবে unbounded/disabled করা হয়েছে বলে source comment ও tests থাকতে পারে। এটি user configuration contract-এর সঙ্গে সাংঘর্ষিক কি না পরীক্ষা করবে; autonomous long-running task-কে আকস্মিকভাবে ছোট timeout-এ কেটে দেবে না।
- REST API-র `/api` middleware-এ authenticated session guard আছে এবং `/api/models/:index/secret` route-এ `requireAuth` আছে। কিন্তু authenticated model test endpoint-এ caller-controlled `api_base`/stored key behavior SSRF/credential-exfiltration risk তৈরি করে কি না পৃথকভাবে যাচাই করবে। “সব REST route public” বা “কোনো route-এ auth নেই” এমন blanket conclusion করবে না।

এই correction-গুলোও চূড়ান্ত সত্য নয়; repository checkout যদি ZIP snapshot থেকে আলাদা হয়, checked-out source-ই authoritative।

## 9. কাজের ক্রম ও stop conditions

কাজের ক্রম হবে:

**A. Audit/report → B. Security fixes → C. Retry/routing/context correctness → D. Provider/tool/skill consolidation → E. Gateway/config/memory decomposition → F. Full verification.**

High-risk change-এ existing behavior-এর উদ্দেশ্য বা migration path পরিষ্কার না হলে অনুমান করে destructive refactor করবে না। Report-এ `BLOCKED`/`DEFERRED` হিসেবে reason লিখবে, কিন্তু বাকি independently safe কাজ চালিয়ে যাবে।

প্রথম deliverable হবে evidence-based `REPORT.md`, `PLAN.md`, `TODO.md`; এরপর একই working session-এ confirmed high-priority fixes implement ও test করবে। শুধু plan লিখে থেমে যেও না।

**Definition of done:** Miki-র নিরাপত্তা বাস্তব execution boundary দ্বারা enforce হবে; local model ব্যর্থ হলে অনুমতি ছাড়া cloud-এ data যাবে না; retries/timeout/fallback bounded ও predictable হবে; local context বাস্তব server capability-র সঙ্গে consistent হবে; tool/skill/provider status বাস্তব behavior প্রতিফলিত করবে; existing user data অক্ষত থাকবে; এবং প্রতিটি পরিবর্তন tests ও source evidence দিয়ে প্রমাণিত হবে।
