# Identity files — Miki runtime context

The `identity/` directory contains the human-editable identity and operating instructions used by Miki. It is not a separate agent engine and it does not grant tools or permissions.

## Runtime loading

Everything the agent knows about itself is in these markdown files. The code (`packages/gateway/src/agent/identity-prompt.ts`) only loads them, in this order, on every model call, and adds the live tool-group state, the live autonomy status and the configured persona:

1. `SOUL.md` — who Miki is: a Computer Operator, not a coding agent (required)
2. `TOOLS.md` — what each tool group is for
3. `AGENTS.md` — how Miki works: look, act, verify, delegate coding, recover, stay active
4. `agents/<id>/AGENTS.md` — optional profile for the selected identity
5. `USER.md` — owner preferences
6. `memory/environment.md` — what Miki learned about this computer

Keep these files short and simple: a local model has a small context window, and the total is meant to stay under about 9,000 characters. Edit the markdown to change the agent; do not add identity text to the code. `packages/core/src/engine/prompt.ts` keeps only a four-line safety fallback.

The autonomous supervisor builds a smaller brief from the same files and parses `DRIVES.md`, `INTERESTS.md` and `HEARTBEAT.md`.

## Authority and safe editing

The actual tool registry, runtime configuration, platform policy, OS permissions, and approval gates are authoritative. A line in an identity file cannot enable a tool, grant access, bypass a confirmation requirement, or start a stopped supervisor.

Keep SOUL/identity/operating instructions internally consistent. Never add blanket rules such as “never refuse” or “never ask permission”; Miki should act autonomously within authority and explain real safety or platform blockers clearly. Preserve the learned-preference and agent-proposed-additions sections when editing files maintained by helper code.

## Installation paths

The runtime identity directory is resolved through `packages/core/src/paths.ts`. In development it may use the project source root; in an OS-installed release it follows the configured Miki config root. Do not hard-code a developer's checkout path in operational documentation.
