import { estimateContext } from "./agent-engine.js";
import { AgentEngine } from "./agent-engine.js";
import { ToolRegistry } from "./tool-registry.js";
import { scriptedLLM } from "./__tests__/scripted-llm.js";
import type { ApprovalGate, ApprovalDecision, EngineEvent, EngineMessage, EngineTool, LLMCompletionOptions } from "./types.js";

function tool(overrides: Partial<EngineTool> & { name: string }): EngineTool {
  return {
    description: overrides.name,
    risk: "read",
    approval: "auto",
    parameters: { type: "object", properties: {}, additionalProperties: false },
    execute: () => ({ ok: true }),
    ...overrides,
  };
}

function setup(replies: Parameters<typeof scriptedLLM>[0], tools: EngineTool[], extra: any = {}) {
  const registry = new ToolRegistry();
  registry.registerAll(tools);
  const llm = scriptedLLM(replies);
  const engine = new AgentEngine({ llm: llm.client, tools: registry, ...extra });
  return { engine, llm, registry };
}

const user = (content: string) => [{ role: "user" as const, content }];

describe("AgentEngine", () => {
  it("returns a normal text answer without a second completion-classification request", async () => {
    const { engine, llm } = setup([{ text: "Here is the answer." }], [tool({ name: "available_action" })]);
    const result = await engine.run({ history: user("Explain this concept."), plan: false });
    expect(result.status).toBe("completed");
    expect(result.finalText).toBe("Here is the answer.");
    expect(llm.requests).toHaveLength(1);
    expect(llm.requests[0].options?.json).not.toBe(true);
  });

  it("refreshes task-aware memory before every model turn with current tool status", async () => {
    const snapshots: Array<{ turn: number; recentActivity: Array<{ tool: string; status: string }> }> = []
    const decisions: string[] = []
    const decisionLogs: Array<Record<string, unknown>> = []
    const { engine, llm } = setup(
      [
        { calls: [{ name: "available_action", args: {} }] },
        { text: "The action is complete." },
      ],
      [tool({ name: "available_action", execute: () => ({ ok: true, result: "current workspace verified" }) })],
      {
        logger: (event: string, details?: Record<string, unknown>) => {
          if (event === "agent.post_llm_decision") {
            decisions.push(String(details?.decision))
            if (details) decisionLogs.push(details)
          }
        },
        turnContextProvider: async (info: { turn: number; recentActivity: Array<{ tool: string; status: string }> }) => {
          snapshots.push({ turn: info.turn, recentActivity: info.recentActivity })
          return `memory-context-for-turn-${info.turn}`
        },
      },
    )

    const result = await engine.run({ history: user("Check the workspace and report the next correct step."), plan: false })
    expect(result.status).toBe("completed")
    expect(snapshots.map((item) => item.turn)).toEqual([1, 2])
    expect(snapshots[0].recentActivity).toHaveLength(0)
    expect(snapshots[1].recentActivity.some((item) => item.tool === "available_action" && item.status === "succeeded")).toBe(true)
    expect(decisions).toEqual(["ACT", "NOTIFY"])
    expect(decisionLogs[0].selectedTools).toEqual(["available_action"])
    expect(decisionLogs[0].hasFinalText).toBe(false)
    expect(decisionLogs[0].promptTokens).toEqual(expect.any(Number))
    expect(decisionLogs[0].completionTokens).toEqual(expect.any(Number))
    expect(decisionLogs[1].selectedTools).toEqual([])
    expect(decisionLogs[1].hasFinalText).toBe(true)
    expect(llm.requests[0].messages.some((message) => String(message.content).includes("memory-context-for-turn-1"))).toBe(true)
    expect(llm.requests[1].messages.some((message) => String(message.content).includes("memory-context-for-turn-2"))).toBe(true)
  })

  it("removes stale turn memory when the next retrieval fails and records its status", async () => {
    const decisionLogs: Array<Record<string, unknown>> = []
    const { engine, llm } = setup(
      [
        { calls: [{ name: "available_action", args: {} }] },
        { text: "The current state is verified." },
      ],
      [tool({ name: "available_action", execute: () => ({ ok: true }) })],
      {
        logger: (event: string, details?: Record<string, unknown>) => {
          if (event === "agent.post_llm_decision" && details) decisionLogs.push(details)
        },
        turnContextProvider: async (info: { turn: number }) => {
          if (info.turn === 1) return "stale-memory-from-turn-one"
          throw new Error("memory store unavailable")
        },
      },
    )
    const result = await engine.run({ history: user("Verify the workspace."), plan: false })
    expect(result.status).toBe("completed")
    expect(llm.requests).toHaveLength(2)
    expect(llm.requests[0].messages.some((message) => String(message.content).includes("stale-memory-from-turn-one"))).toBe(true)
    expect(llm.requests[1].messages.some((message) => String(message.content).includes("stale-memory-from-turn-one"))).toBe(false)
    expect(decisionLogs.map((entry) => entry.memoryStatus)).toEqual(["recalled", "failed"])
  })

  it("records NO_OP for empty model completions instead of inventing a user message or action", async () => {
    const decisions: string[] = []
    const { engine } = setup([{ text: "" }], [tool({ name: "available_action" })], {
      logger: (event: string, details?: Record<string, unknown>) => {
        if (event === "agent.post_llm_decision") decisions.push(String(details?.decision))
      },
    })
    const result = await engine.run({ history: user("Check whether any action is needed."), plan: false })
    expect(result.status).toBe("failed")
    expect(decisions).toEqual(["NO_OP", "NO_OP"])
  })

  it("omits both generated and history system prompts when system prompts are disabled", async () => {
    const registry = new ToolRegistry();
    const llm = scriptedLLM([{ text: "Prompt disabled correctly." }]);
    const engine = new AgentEngine({
      llm: llm.client,
      tools: registry,
      systemPrompt: "GENERATED SYSTEM PROMPT MUST NOT APPEAR",
      systemPromptEnabled: false,
    });
    const result = await engine.run({
      plan: false,
      history: [
        { role: "system", content: "HISTORICAL SYSTEM PROMPT MUST NOT APPEAR" },
        { role: "user", content: "test the prompt switch" },
      ],
    });
    expect(result.status).toBe("completed");
    expect(llm.requests[0].messages.some((message) => message.role === "system")).toBe(false);
    expect(JSON.stringify(llm.requests[0].messages)).not.toContain("MUST NOT APPEAR");
  });

  it("persists safe turn-boundary checkpoints and resumes without repeating completed tools", async () => {
    const execute = jest.fn(async () => ({ ok: true, value: "persisted tool result" }));
    const first = setup(
      [{ calls: [{ name: "save_it", args: { value: "checkpoint" } }] }],
      [tool({
        name: "save_it",
        risk: "config_write",
        execute,
        parameters: { type: "object", properties: { value: { type: "string" } }, required: ["value"] },
      })],
    );
    let checkpoint: import("./types.js").EngineRunCheckpoint | undefined;
    await expect(first.engine.run({
      history: user("perform the durable task"),
      onCheckpoint: (saved) => {
        checkpoint = saved;
        if (saved.toolCalls.some((record) => record.status === "succeeded")) throw new Error("simulated gateway crash after checkpoint");
      },
    })).rejects.toThrow(/simulated gateway crash/);
    expect(checkpoint?.turns).toBe(1);
    expect(checkpoint?.messages.some((message) => message.role === "tool" && String(message.content).includes("persisted tool result"))).toBe(true);
    expect(checkpoint?.messages.some((message) => message.role === "system")).toBe(false);
    expect(execute).toHaveBeenCalledTimes(1);

    const resumedRegistry = new ToolRegistry();
    resumedRegistry.register(tool({ name: "save_it", risk: "config_write", execute }));
    let resumedMessages: EngineMessage[] = [];
    const resumedClient = {
      model: "resume-model",
      async complete(messages: EngineMessage[], _options: LLMCompletionOptions = {}) {
        resumedMessages = structuredClone(messages);
        return { choices: [{ message: { role: "assistant", content: "The saved work is complete." } }], usage: { prompt_tokens: 10, completion_tokens: 4, total_tokens: 14 } };
      },
    };
    const resumedEngine = new AgentEngine({ llm: resumedClient as never, tools: resumedRegistry, systemPromptEnabled: false });
    const result = await resumedEngine.run({
      history: user("perform the durable task"),
      plan: false,
      resume: checkpoint!,
    });
    expect(result.status).toBe("completed");
    expect(result.turns).toBe(2);
    expect(result.toolCalls).toHaveLength(1);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(resumedMessages.some((message) => message.role === "tool" && String(message.content).includes("persisted tool result"))).toBe(true);
  });


  it("continues beyond 120 tool calls, 50 iterations and 12 turns without explicit caps", async () => {
    const replies = Array.from({ length: 130 }, (_, index) => ({
      calls: [{ name: "record", args: { index } }],
    }));
    replies.push({ text: "Finished all 130 operations." } as never);
    const execute = jest.fn(async () => ({ ok: true }));
    const { engine, llm } = setup(replies as never, [tool({
      name: "record",
      parameters: { type: "object", properties: { index: { type: "number" } }, required: ["index"] },
      execute,
    })]);
    const result = await engine.run({ history: user("perform 130 independent operations") });
    expect(result.status).toBe("completed");
    expect(result.turns).toBe(131);
    expect(result.toolCalls.filter((call) => call.status === "succeeded")).toHaveLength(130);
    expect(execute).toHaveBeenCalledTimes(130);
    expect(llm.requests.length).toBeGreaterThan(130);
  });

  it("renews a tool lease and emits a heartbeat for a healthy long-running operation", async () => {
    const { engine } = setup(
      [{ calls: [{ name: "long_task" }] }, { text: "Long operation completed." }],
      [tool({
        name: "long_task",
        timeoutMs: 15,
        execute: async (_input, context) => {
          expect(context.extendLease?.(250)).toBe(true);
          context.heartbeat?.("download chunk 1/2");
          await new Promise((resolve) => setTimeout(resolve, 60));
          context.heartbeat?.("download chunk 2/2");
          return { ok: true };
        },
      })],
    );
    const events: EngineEvent[] = [];
    const result = await engine.run({ history: user("wait for long task"), onEvent: (event) => events.push(event) });
    expect(result.status).toBe("completed");
    expect(events.filter((event) => event.type === "tool.heartbeat")).toHaveLength(3);
  });

  it("retries transient model failures within the default per-turn ceiling until recovery", async () => {
    let attempts = 0;
    const llm = {
      model: "retry-model",
      async complete() {
        attempts += 1;
        if (attempts <= 3) throw Object.assign(new Error("HTTP 503 temporarily unavailable"), { status: 503 });
        return { choices: [{ message: { role: "assistant", content: "Recovered." } }] };
      },
    };
    const engine = new AgentEngine({ llm: llm as never, tools: new ToolRegistry() });
    const events: EngineEvent[] = [];
    const result = await engine.run({
      history: user("answer after provider recovery"),
      retryTransient: { baseDelayMs: 1, maxDelayMs: 2 },
      onEvent: (event) => events.push(event),
    });
    expect(result.status).toBe("completed");
    expect(result.finalText).toBe("Recovered.");
    expect(attempts).toBe(4);
    expect(events.filter((event) => event.type === "model.retrying")).toHaveLength(3);
  });

  it("answers a plain message in one turn without planning", async () => {
    const { engine, llm } = setup([{ text: "Hello!" }], [tool({ name: "ping" })]);
    const events: EngineEvent[] = [];
    const result = await engine.run({ history: user("hi"), onEvent: (e) => events.push(e) });
    expect(result.status).toBe("completed");
    expect(result.finalText).toBe("Hello!");
    expect(result.turns).toBe(1);
    expect(result.plan).toBeUndefined();
    expect(result.usage.totalTokens).toBe(15);
    expect(llm.requests).toHaveLength(1);
    expect(events.map((e) => e.type)).toEqual([
      "run.started",
      "turn.started",
      "model.call_started",
      "message.final",
      "run.budget",
      "run.finished",
    ]);
  });

  it("executes model-selected actions without an intermediate completion-classification request", async () => {
    const execute = jest.fn(async () => ({ ok: true, path: "docs/demo_test.txt" }));
    const { engine, llm } = setup(
      [
        { calls: [{ name: "file_write", args: { path: "docs/demo_test.txt", content: "demo" } }] },
        { text: "Done — the file was written and verified." },
      ],
      [tool({
        name: "file_write",
        execute,
        parameters: { type: "object", properties: { path: { type: "string" }, content: { type: "string" } }, required: ["path", "content"] },
      })],
    );
    const result = await engine.run({ history: user("Show me a real example: write a file and verify it"), plan: false });
    expect(result.status).toBe("completed");
    expect(result.finalText).toContain("written");
    expect(execute).toHaveBeenCalledTimes(1);
    expect(llm.requests).toHaveLength(2);
  });

  it("forwards streamed text as message.delta events before the final answer", async () => {
    const llm = {
      model: "stream-model",
      async complete(_messages: unknown, options: { onTextDelta?: (delta: string) => void } = {}) {
        for (const part of ["Hel", "lo ", "there"]) options.onTextDelta?.(part);
        return { choices: [{ message: { role: "assistant", content: "Hello there" } }], usage: { total_tokens: 4 } };
      },
    };
    const engine = new AgentEngine({ llm: llm as never, tools: new ToolRegistry() });
    const events: EngineEvent[] = [];
    const result = await engine.run({ history: user("hi"), onEvent: (e) => events.push(e) });
    expect(result.finalText).toBe("Hello there");
    const deltas = events.filter((e) => e.type === "message.delta").map((e) => (e as { delta: string }).delta);
    expect(deltas).toEqual(["Hel", "lo ", "there"]);
    const types = events.map((e) => e.type);
    expect(types.indexOf("message.delta")).toBeLessThan(types.indexOf("message.final"));
  });

  it("runs a multi-step tool loop and feeds results back to the model", async () => {
    const readFile = jest.fn(async (input: Record<string, unknown>) => ({ content: `data:${input.path}` }));
    const { engine, llm } = setup(
      [
        { calls: [{ name: "read_it", args: { path: "a.txt" } }], text: "Reading a" },
        { calls: [{ name: "read_it", args: { path: "b.txt" } }] },
        { text: "Both files read." },
      ],
      [
        tool({
          name: "read_it",
          parameters: {
            type: "object",
            required: ["path"],
            properties: { path: { type: "string" } },
          },
          execute: readFile,
        }),
      ],
    );
    const events: EngineEvent[] = [];
    const result = await engine.run({ history: user("hello"), onEvent: (e) => events.push(e) });

    expect(result.status).toBe("completed");
    expect(result.turns).toBe(3);
    expect(result.toolCalls.map((c) => c.status)).toEqual(["succeeded", "succeeded"]);
    expect(readFile).toHaveBeenCalledTimes(2);

    // The tool result must be visible to the model on the next turn.
    const lastRequest = llm.requests[2].messages;
    const toolMessages = lastRequest.filter((m) => m.role === "tool");
    expect(toolMessages).toHaveLength(2);
    expect(toolMessages[0].content).toContain("data:a.txt");
    expect(events.some((e) => e.type === "thought")).toBe(true);
    // Text written next to tool calls was addressed to the user: it is marked so it is kept, not retracted.
    const thoughts = events.filter((e): e is Extract<EngineEvent, { type: "thought" }> => e.type === "thought");
    expect(thoughts).toEqual([expect.objectContaining({ turn: 1, content: "Reading a", interim: true })]);
    const statuses = events
      .filter((e): e is Extract<EngineEvent, { type: "tool.call" }> => e.type === "tool.call")
      .map((e) => e.call.status);
    expect(statuses).toEqual(["requested", "running", "succeeded", "requested", "running", "succeeded"]);
  });

  it("generates a user-facing task understanding before executing a tool-first action", async () => {
    const order: string[] = [];
    const execute = jest.fn(async () => {
      order.push("tool");
      return { ok: true };
    });
    const { engine, llm } = setup(
      [
        { calls: [{ name: "create_account" }] },
        { text: "I understand you want an account created; I will complete the signup steps and verify the result." },
        { text: "The signup process is complete." },
      ],
      [tool({ name: "create_account", execute })],
    );
    const events: EngineEvent[] = [];
    const result = await engine.run({
      history: user("Create an account and confirm whether signup succeeds."),
      preActionUpdates: true,
      onEvent: (event) => {
        events.push(event);
        if (event.type === "thought" && event.interim) order.push("notice");
      },
    });

    expect(result.status).toBe("completed");
    expect(order).toEqual(["notice", "tool"]);
    expect(events).toContainEqual(expect.objectContaining({
      type: "thought",
      interim: true,
      content: expect.stringContaining("account created"),
    }));
    const noticeRequest = llm.requests.find((request) => request.options?.toolChoice === "none");
    expect(noticeRequest?.messages.at(-1)?.content).toContain("Before the first action");
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("interrupts an in-flight model completion and discards its stale answer", async () => {
    let steer: (text: string) => boolean = () => false;
    const { engine } = setup(
      [
        async () => { steer("one more thing"); return { text: "Stale answer." }; },
        { text: "Second answer." },
      ],
      [],
      { steerInterrupt: true },
    );
    const events: EngineEvent[] = [];
    let runId = "";
    steer = (text) => engine.steer(runId, text);
    const result = await engine.run({
      history: user("hello"),
      onEvent: (e) => { runId = e.runId; events.push(e); },
    });

    expect(result.finalText).toBe("Second answer.");
    expect(events.filter((e) => e.type === "model.steer_interrupt")).toHaveLength(1);
    expect(events.filter((e) => e.type === "thought")).toHaveLength(0);
    expect(events.filter((e) => e.type === "model.retrying" || e.type === "model.fallback")).toHaveLength(0);
    expect(events.filter((e) => e.type === "message.final")).toHaveLength(1);
  });

  it("aborts only the current model call when a new message arrives and does not count it as a retry", async () => {
    let startedResolve!: () => void;
    const started = new Promise<void>((resolve) => { startedResolve = resolve; });
    const requests: Array<{ messages: any[]; options: any }> = [];
    const llm = {
      model: "steer-test-model",
      async complete(messages: any[], options: any = {}) {
        requests.push({ messages, options });
        if (requests.length === 1) {
          return await new Promise<any>((_resolve, reject) => {
            options.onTextDelta?.("partial draft");
            options.signal?.addEventListener("abort", () => reject(new Error("request aborted")), { once: true });
            startedResolve();
          });
        }
        return { choices: [{ message: { role: "assistant", content: "Updated answer." } }], usage: { total_tokens: 5 } };
      },
    };
    const engine = new AgentEngine({ llm: llm as never, tools: new ToolRegistry(), steerInterrupt: true });
    const events: EngineEvent[] = [];
    const running = engine.run({ runId: "steer-run", history: user("Original request"), onEvent: (event) => events.push(event) });
    await started;
    expect(engine.steer("steer-run", { text: "Use the updated requirement", messageId: "steer-message" })).toBe(true);

    const result = await running;
    expect(result.status).toBe("completed");
    expect(result.finalText).toBe("Updated answer.");
    expect(requests).toHaveLength(2);
    expect(requests[0].options.signal.aborted).toBe(true);
    expect(requests[1].messages.some((message) => message.role === "user" && String(message.content).includes("Use the updated requirement"))).toBe(true);
    expect(String(requests[1].messages.find((message) => message.role === "user" && String(message.content).includes("[Follow-up received at"))?.content)).toMatch(/\[Follow-up received at \d{4}-[^\]]*message_id=steer-message/);
    expect(events.some((event) => event.type === "thought" && event.content === "partial draft")).toBe(true);
    expect(events.filter((event) => event.type === "model.retrying" || event.type === "model.fallback")).toHaveLength(0);
  });

  it("keeps steering non-interrupting when steerInterrupt is disabled", async () => {
    let startedResolve!: () => void;
    let releaseFirst!: () => void;
    const started = new Promise<void>((resolve) => { startedResolve = resolve; });
    const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve; });
    const requests: Array<{ messages: any[]; options: any }> = [];
    const llm = {
      model: "steer-opt-out-model",
      async complete(messages: any[], options: any = {}) {
        requests.push({ messages, options });
        if (requests.length === 1) {
          startedResolve();
          await firstGate;
          return { choices: [{ message: { role: "assistant", content: "Stale draft." } }] };
        }
        return { choices: [{ message: { role: "assistant", content: "Updated answer." } }], usage: { total_tokens: 5 } };
      },
    };
    const engine = new AgentEngine({ llm: llm as never, tools: new ToolRegistry(), steerInterrupt: false });
    const events: EngineEvent[] = [];
    const running = engine.run({ runId: "steer-opt-out-run", history: user("Original request"), onEvent: (event) => events.push(event) });
    await started;
    expect(engine.steer("steer-opt-out-run", { text: "Use the updated requirement" })).toBe(true);
    expect(requests[0].options.signal.aborted).toBe(false);
    releaseFirst();

    const result = await running;
    expect(result.status).toBe("completed");
    expect(result.finalText).toBe("Updated answer.");
    expect(requests[0].options.signal.aborted).toBe(false);
    expect(requests[1].messages.some((message) => message.role === "user" && String(message.content).includes("Use the updated requirement"))).toBe(true);
    expect(events.some((event) => event.type === "thought" && event.content === "Stale draft." && event.interim === true)).toBe(true);
    expect(events.filter((event) => event.type === "model.steer_interrupt")).toHaveLength(0);
  });

  it("keeps user Stop separate from a steering interrupt", async () => {
    let startedResolve!: () => void;
    const started = new Promise<void>((resolve) => { startedResolve = resolve; });
    const stop = new AbortController();
    const llm = {
      model: "stop-test-model",
      async complete(_messages: any[], options: any = {}) {
        return await new Promise<any>((_resolve, reject) => {
          options.signal?.addEventListener("abort", () => reject(new Error("request aborted")), { once: true });
          startedResolve();
        });
      },
    };
    const engine = new AgentEngine({ llm: llm as never, tools: new ToolRegistry() });
    const running = engine.run({ runId: "stop-run", history: user("Original request"), signal: stop.signal });
    await started;
    stop.abort();
    const result = await running;
    expect(result.status).toBe("cancelled");
    expect(result.error).toBe("Run cancelled.");
  });

  it("hands the images and message ids of a steered message to the model and the event stream", async () => {
    let runId = "";
    let engineRef: AgentEngine | undefined;
    const { engine, llm } = setup(
      [
        async () => {
          engineRef!.steer(runId, { text: "use this style", imageUrls: ["data:image/png;base64,AAAA", ""], messageId: "m1" });
          engineRef!.steer(runId, { text: "", imageUrls: ["data:image/png;base64,BBBB"], messageId: "m2" });
          return { text: "First answer." };
        },
        { text: "Second answer." },
      ],
      [],
    );
    engineRef = engine;
    const events: EngineEvent[] = [];
    await engine.run({ history: user("hello"), onEvent: (e) => { runId = e.runId; events.push(e); } });

    const steered = llm.requests.flatMap((request) => request.messages).filter((message) => message.role === "user" && String(message.content).includes("[Follow-up received at"));
    expect(steered).toHaveLength(2);
    expect(steered.map((message) => message.image_urls)).toEqual([
      ["data:image/png;base64,AAAA"],
      ["data:image/png;base64,BBBB"],
    ]);
    expect(String(steered[0].content)).toContain("message_id=m1");
    expect(String(steered[0].content)).toContain("use this style");
    expect(String(steered[1].content)).toContain("message_id=m2");
    expect(events.find((e) => e.type === "user.steer")).toEqual(expect.objectContaining({ count: 2, messageIds: ["m1", "m2"] }));
  });

  it("rejects a steered message with neither text nor images", () => {
    const { engine } = setup([{ text: "ok" }], []);
    expect(engine.steer("no-such-run", { text: "hi" })).toBe(false);
  });

  it("tells the model not to repeat a reply the user already got for a queued message", async () => {
    let runId = "";
    let engineRef: AgentEngine | undefined;
    let acknowledged = false;
    const { engine, llm } = setup(
      [
        async () => {
          engineRef!.steer(runId, { text: "also rename the file", messageId: "m1" });
          acknowledged = engineRef!.noteSteerAcknowledged(runId, "m1", "Got it, I will rename it after this step.");
          return { text: "First answer." };
        },
        { text: "Second answer." },
      ],
      [],
    );
    engineRef = engine;
    await engine.run({ history: user("hello"), onEvent: (e) => { runId = e.runId; } });

    expect(acknowledged).toBe(true);
    const steered = llm.requests.flatMap((request) => request.messages).find((message) => String(message.content).includes("message_id=m1"));
    expect(String(steered?.content)).toContain("You already acknowledged this message: \"Got it, I will rename it after this step.\"");
    // Once the run has read the message it can no longer be acknowledged.
    expect(engine.noteSteerAcknowledged(runId, "m1", "late")).toBe(false);
  });

  it("marks direct-response plan steps done when the final answer is delivered", async () => {
    const { engine } = setup(
      [
        { text: JSON.stringify({ steps: [{ title: "Read the file", tool: "ping" }, { title: "Summarize", tool: null }] }) },
        { calls: [{ name: "ping" }] },
        { text: "done" },
      ],
      [tool({ name: "ping" })],
    );
    const events: EngineEvent[] = [];
    const history = user("First read the config file and then summarize it, then check the setting");
    const plan = await engine.plan("First read the config file and then summarize it, then check the setting");
    const result = await engine.run({
      history,
      plan,
      onEvent: (e) => events.push(e),
    });
    expect(result.plan?.source).toBe("llm");
    expect(result.plan?.steps.map((s) => s.status)).toEqual(["done", "skipped"]);
    expect(events.filter((e) => e.type === "plan.created")).toHaveLength(1);
  });

  it("verifies every successful action before marking its plan step complete", async () => {
    const llm = scriptedLLM([
      { calls: [{ name: "create_file", args: { path: "notes.txt" } }] },
      { text: JSON.stringify({ status: "verified", reason: "The file exists with the expected content.", evidence: ["Independent file inspection returned notes.txt"] }) },
      { text: "The file was created and independently verified." },
    ]);
    const registry = new ToolRegistry();
    registry.register(tool({ name: "create_file", parameters: { type: "object", properties: { path: { type: "string" } } }, risk: "config_write", execute: () => ({ path: "notes.txt" }) }));
    const engine = new AgentEngine({ llm: llm.client, tools: registry });
    const plan = {
      id: "plan-verify",
      goal: "Create notes.txt",
      source: "llm" as const,
      complexity: "simple" as const,
      createdAt: new Date(0).toISOString(),
      steps: [{ id: "s1", title: "Create and verify notes.txt", tool: "create_file", status: "pending" as const }],
    };
    const events: EngineEvent[] = [];
    const result = await engine.run({ history: user("Create notes.txt"), plan, verifyActions: true, onEvent: (event) => events.push(event) });

    expect(result.status).toBe("completed");
    expect(result.toolCalls[0].actionVerification).toMatchObject({ status: "verified", evidence: ["Independent file inspection returned notes.txt"] });
    expect(result.plan?.steps[0].status).toBe("done");
    expect(events).toContainEqual(expect.objectContaining({ type: "run.phase", phase: "verification", status: "started" }));
    expect(events).toContainEqual(expect.objectContaining({ type: "run.phase", phase: "verification", status: "completed" }));
  });

  it("runs two current-intent checks before executing any tool step", async () => {
    const execute = jest.fn(async () => ({ sent: true }));
    const { engine, llm } = setup([
      { calls: [{ name: "send_owner_update", args: { message: "The requested report is ready." } }] },
      { text: JSON.stringify({ decision: "proceed", reason: "The update is directly relevant to the current request." }) },
      { text: JSON.stringify({ decision: "proceed", reason: "A concise completion notice is timely." }) },
      { text: "The report is ready." },
    ], [tool({
      name: "send_owner_update",
      risk: "config_write",
      execute,
      parameters: { type: "object", properties: { message: { type: "string" } }, required: ["message"] },
    })], { preActionDoubleCheck: true });

    const result = await engine.run({ history: user("Prepare the report and let me know when it is ready."), plan: false });

    expect(result.status).toBe("completed");
    expect(execute).toHaveBeenCalledTimes(1);
    expect(result.toolCalls[0].preActionVerification).toMatchObject({
      status: "passed",
      checks: [
        { pass: 1, status: "proceed" },
        { pass: 2, status: "proceed" },
      ],
    });
    expect(llm.requests).toHaveLength(4);
    expect(String(llm.requests[1].messages[0].content)).toContain("CHECK 1");
    expect(String(llm.requests[2].messages[0].content)).toContain("CHECK 2");
  });

  it("checks ordinary work steps as well as outbound-message steps", async () => {
    const execute = jest.fn(async () => ({ content: "The target file exists." }));
    const { engine, llm } = setup([
      { calls: [{ name: "inspect_workspace" }] },
      { text: JSON.stringify({ decision: "proceed", reason: "Inspecting the workspace is the first requested task step." }) },
      { text: JSON.stringify({ decision: "proceed", reason: "The read remains aligned with the active request." }) },
      { text: "I checked the workspace." },
    ], [tool({ name: "inspect_workspace", risk: "read", execute })], { preActionDoubleCheck: true });

    const result = await engine.run({ history: user("Inspect the workspace and report the current project state."), plan: false });

    expect(result.status).toBe("completed");
    expect(execute).toHaveBeenCalledTimes(1);
    expect(result.toolCalls[0].preActionVerification?.status).toBe("passed");
    expect(llm.requests).toHaveLength(4);
  });

  it("does not execute a step when either current-intent check blocks it", async () => {
    const execute = jest.fn(async () => ({ sent: true }));
    const { engine } = setup([
      { calls: [{ name: "send_owner_update", args: { message: "A routine update" } }] },
      { text: JSON.stringify({ decision: "proceed", reason: "The general task is active." }) },
      { text: JSON.stringify({ decision: "block", reason: "The owner asked not to receive routine status messages." }) },
      { text: "I held the message because the latest context says not to send routine updates." },
    ], [tool({
      name: "send_owner_update",
      risk: "config_write",
      execute,
      parameters: { type: "object", properties: { message: { type: "string" } }, required: ["message"] },
    })], { preActionDoubleCheck: true });

    const result = await engine.run({ history: user("Complete the report, but do not send routine updates."), plan: false });

    expect(result.status).toBe("completed");
    expect(execute).not.toHaveBeenCalled();
    expect(result.toolCalls[0]).toMatchObject({
      status: "blocked",
      preActionVerification: { status: "blocked", checks: [{ status: "proceed" }, { status: "block" }] },
    });
    expect(String(result.toolCalls[0].error)).toContain("No tool action was executed");
  });

  it("uses one pre-action verification by default when double-check is off", async () => {
    const execute = jest.fn(async () => ({ ok: true }));
    const { engine, llm } = setup([
      { calls: [{ name: "safe_action" }] },
      { text: JSON.stringify({ decision: "proceed", reason: "The action directly matches the latest request." }) },
      { text: "Completed after one pre-action verification." },
    ], [tool({ name: "safe_action", execute })], { preActionDoubleCheck: false });

    const result = await engine.run({ history: user("Run the action."), plan: false });

    expect(result.status).toBe("completed");
    expect(execute).toHaveBeenCalledTimes(1);
    expect(result.toolCalls[0].preActionVerification).toMatchObject({
      status: "passed",
      checks: [{ pass: 1, status: "proceed" }],
    });
    expect(llm.requests).toHaveLength(3);
  });

  it("skips the extra model checks for read-only tools when the verification scope is risky", async () => {
    const execute = jest.fn(async () => ({ content: "The target file exists." }));
    const { engine, llm } = setup([
      { calls: [{ name: "inspect_workspace" }] },
      { text: "I checked the workspace." },
    ], [tool({ name: "inspect_workspace", risk: "read", execute })], { preActionDoubleCheck: false, verificationScope: "risky", verifyActions: true });

    const result = await engine.run({ history: user("Inspect the workspace."), plan: false });

    expect(result.status).toBe("completed");
    expect(execute).toHaveBeenCalledTimes(1);
    // Only the two main model calls: no intent check before and no result check after.
    expect(llm.requests).toHaveLength(2);
    expect(result.toolCalls[0].preActionVerification).toBeUndefined();
  });

  it("still checks a state-changing tool when the verification scope is risky", async () => {
    const execute = jest.fn(async () => ({ ok: true }));
    const { engine, llm } = setup([
      { calls: [{ name: "write_notes" }] },
      { text: JSON.stringify({ decision: "proceed", reason: "Matches the request." }) },
      { text: "Done." },
    ], [tool({ name: "write_notes", risk: "config_write", execute })], { preActionDoubleCheck: false, verificationScope: "risky" });

    const result = await engine.run({ history: user("Write the notes."), plan: false });

    expect(result.status).toBe("completed");
    expect(result.toolCalls[0].preActionVerification).toMatchObject({ status: "passed" });
    expect(llm.requests).toHaveLength(3);
  });

  it("does not mark an action done when independent verification needs more evidence", async () => {
    const llm = scriptedLLM([
      { calls: [{ name: "start_job" }] },
      { text: JSON.stringify({ status: "needs_more_evidence", reason: "The result only confirms that the job was accepted.", evidence: [] }) },
      { text: "The job was accepted, but I could not verify that it finished." },
    ]);
    const registry = new ToolRegistry();
    registry.register(tool({ name: "start_job", risk: "config_write", execute: () => ({ ok: true, accepted: true }) }));
    const engine = new AgentEngine({ llm: llm.client, tools: registry });
    const plan = {
      id: "plan-unverified",
      goal: "Complete the job",
      source: "llm" as const,
      complexity: "simple" as const,
      createdAt: new Date(0).toISOString(),
      steps: [{ id: "s1", title: "Complete the job", tool: "start_job", status: "pending" as const }],
    };
    const result = await engine.run({ history: user("Complete the job"), plan, verifyActions: true });

    expect(result.status).toBe("completed");
    expect(result.toolCalls[0].actionVerification?.status).toBe("needs_more_evidence");
    expect(result.plan?.steps[0].status).toBe("needs_review");
  });


  it("records verifier outages explicitly without claiming the action was independently verified", async () => {
    const llm = scriptedLLM([
      { calls: [{ name: "start_job" }] },
      { error: "verification provider unavailable" },
      { text: "The tool accepted the request, but completion could not be independently verified." },
    ]);
    const registry = new ToolRegistry();
    registry.register(tool({ name: "start_job", risk: "config_write", execute: () => ({ accepted: true }) }));
    const engine = new AgentEngine({ llm: llm.client, tools: registry });
    const plan = {
      id: "plan-verifier-unavailable",
      goal: "Start the job",
      source: "llm" as const,
      complexity: "simple" as const,
      createdAt: new Date(0).toISOString(),
      steps: [{ id: "s1", title: "Start the job", tool: "start_job", status: "pending" as const }],
    };
    const result = await engine.run({ history: user("Start the job"), plan, verifyActions: true });

    expect(result.toolCalls[0].status).toBe("succeeded"); // the tool executed
    expect(result.toolCalls[0].actionVerification?.status).toBe("unavailable"); // goal effect is unproven
    expect(result.plan?.steps[0].status).toBe("needs_review");
  });

  it("blocks a tool call that claims a plan step assigned to another tool", async () => {
    const execute = jest.fn(async () => ({ ok: true }));
    const { engine } = setup([
      { calls: [{ name: "write_file", args: { plan_step_id: "s1", path: "notes.txt" } }] },
      { text: "The planned step was not run because this tool does not match its assignment." },
    ], [tool({ name: "write_file", risk: "config_write", execute })]);
    const plan = {
      id: "plan-tool-mismatch",
      goal: "Read then write",
      source: "llm" as const,
      complexity: "multi_step" as const,
      createdAt: new Date(0).toISOString(),
      steps: [{ id: "s1", title: "Read the source", tool: "read_file", status: "pending" as const }],
    };

    const result = await engine.run({ history: user("Read then write"), plan });
    expect(execute).not.toHaveBeenCalled();
    expect(result.toolCalls[0]).toMatchObject({ status: "blocked", planStepId: "s1" });
    expect(result.toolCalls[0].error).toContain("assigned to read_file");
  });

  it("blocks a requested plan step until its dependencies are complete", async () => {
    const execute = jest.fn(async () => ({ ok: true }));
    const { engine } = setup([
      { calls: [{ name: "write_file", args: { plan_step_id: "s2", path: "notes.txt" } }] },
      { text: "The write was held until its prerequisite step is completed." },
    ], [tool({ name: "write_file", risk: "config_write", execute })]);
    const plan = {
      id: "plan-dependency",
      goal: "Inspect then write",
      source: "llm" as const,
      complexity: "multi_step" as const,
      createdAt: new Date(0).toISOString(),
      steps: [
        { id: "s1", title: "Inspect the source", tool: "read_file", status: "pending" as const },
        { id: "s2", title: "Write the update", tool: "write_file", dependsOn: ["s1"], status: "pending" as const },
      ],
    };

    const result = await engine.run({ history: user("Inspect then write"), plan });
    expect(execute).not.toHaveBeenCalled();
    expect(result.toolCalls[0]).toMatchObject({ status: "blocked", planStepId: "s2" });
    expect(result.toolCalls[0].error).toContain("prerequisite step(s) [s1]");
  });


  it("does not mark a shared plan step done while another parallel call for that step is still running", async () => {
    const firstStarted = jest.fn();
    let releaseSecond!: () => void;
    const secondGate = new Promise<void>((resolve) => { releaseSecond = resolve; });
    let executions = 0;
    const registry = new ToolRegistry();
    registry.register(tool({
      name: "read_file", parameters: { type: "object", properties: { path: { type: "string" } } },
      risk: "read",
      parallelSafe: true,
      execute: async () => {
        executions += 1;
        if (executions === 1) {
          firstStarted();
          return { content: "first file read" };
        }
        await secondGate;
        return { content: "second file read" };
      },
    }));
    const llm = scriptedLLM([
      { calls: [
        { name: "read_file", args: { plan_step_id: "s1", path: "a.ts" } },
        { name: "read_file", args: { plan_step_id: "s1", path: "b.ts" } },
      ] },
      { text: "Both files were inspected." },
    ]);
    const engine = new AgentEngine({ llm: llm.client, tools: registry });
    const plan = {
      id: "plan-parallel-same-step",
      goal: "Inspect two files",
      source: "llm" as const,
      complexity: "simple" as const,
      createdAt: new Date(0).toISOString(),
      steps: [{ id: "s1", title: "Inspect both files", tool: "read_file", status: "pending" as const }],
    };
    const events: EngineEvent[] = [];
    const running = engine.run({ history: user("Inspect both files"), plan, onEvent: (event) => events.push(event) });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(firstStarted).toHaveBeenCalled();
    expect(events.filter((event) => event.type === "plan.updated").every((event) => event.type !== "plan.updated" || event.plan.steps[0].status !== "done")).toBe(true);
    releaseSecond();
    const result = await running;
    expect(result.plan?.steps[0].status).toBe("done");
  });

  it("does not let one verified parallel call hide another unverified call on the same plan step", async () => {
    let verificationStarted!: () => void;
    let releaseVerification!: () => void;
    const started = new Promise<void>((resolve) => { verificationStarted = resolve; });
    const verificationGate = new Promise<void>((resolve) => { releaseVerification = resolve; });
    let modelCalls = 0;
    const client = {
      model: "parallel-verification-model",
      async complete() {
        modelCalls += 1;
        if (modelCalls === 1) {
          return { choices: [{ message: { role: "assistant", content: null, tool_calls: [
            { id: "call-a", type: "function", function: { name: "write_file", arguments: JSON.stringify({ plan_step_id: "s1", path: "a.txt" }) } },
            { id: "call-b", type: "function", function: { name: "write_file", arguments: JSON.stringify({ plan_step_id: "s1", path: "b.txt" }) } },
          ] } }] };
        }
        if (modelCalls === 2) {
          verificationStarted();
          await verificationGate;
          throw new Error("independent verifier unavailable");
        }
        return { choices: [{ message: { role: "assistant", content: "One write was verified; the other could not be verified." } }] };
      },
    };
    const registry = new ToolRegistry();
    registry.register(tool({
      name: "write_file",
      risk: "config_write",
      parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"], additionalProperties: false },
      execute: async (args: Record<string, unknown>) => args.path === "a.txt"
        ? { content: "The write request was accepted; completion is not confirmed." }
        : { ok: true, path: "b.txt" },
    }));
    const engine = new AgentEngine({ llm: client as never, tools: registry });
    const plan = {
      id: "plan-parallel-unverified",
      goal: "Write two files",
      source: "llm" as const,
      complexity: "simple" as const,
      createdAt: new Date(0).toISOString(),
      steps: [{ id: "s1", title: "Write both files", tool: "write_file", status: "pending" as const }],
    };
    const running = engine.run({ history: user("Write both files"), plan, verifyActions: true });
    await started;
    releaseVerification();
    const result = await running;

    expect(result.toolCalls).toHaveLength(2);
    expect(result.toolCalls.some((record) => record.actionVerification?.status === "verified")).toBe(true);
    expect(result.toolCalls.some((record) => record.actionVerification?.status === "unavailable")).toBe(true);
    expect(result.plan?.steps[0].status).not.toBe("done");
  });

  it("restores persisted steering messages and marks their stable IDs as consumed", async () => {
    const markRead = jest.fn();
    const persistence = {
      enqueue: jest.fn(),
      load: jest.fn(() => [{ messageId: "persisted-message", text: "Also check the mobile layout", imageUrls: [], receivedAt: 1_700_000_000_000 }]),
      markRead,
      acknowledge: jest.fn(),
    };
    const { engine, llm } = setup([{ text: "I checked the mobile layout too." }], [], { steerPersistence: persistence });
    const events: EngineEvent[] = [];
    await engine.run({ runId: "restore-steer-run", history: user("Review the page"), onEvent: (event) => events.push(event) });

    expect(persistence.load).toHaveBeenCalledWith("restore-steer-run");
    expect(markRead).toHaveBeenCalledWith("restore-steer-run", ["persisted-message"]);
    expect(llm.requests[0].messages.some((message) => String(message.content).includes("Also check the mobile layout"))).toBe(true);
    expect(events).toContainEqual(expect.objectContaining({ type: "user.steer", messageIds: ["persisted-message"] }));
  });

  it("returns an error to the model for invalid JSON, unknown tools and bad arguments", async () => {
    const { engine, llm } = setup(
      [
        {
          calls: [
            { name: "needs_path", rawArgs: "{not json" },
            { name: "does_not_exist" },
            { name: "needs_path", args: {} },
          ],
        },
        { text: "recovered" },
      ],
      [
        tool({
          name: "needs_path",
          parameters: { type: "object", required: ["path"], properties: { path: { type: "string" } } },
        }),
      ],
    );
    const result = await engine.run({ history: user("hi") });
    expect(result.status).toBe("completed");
    expect(result.toolCalls.map((c) => c.status)).toEqual(["failed", "failed", "failed"]);
    const toolMessages = llm.requests[1].messages.filter((m) => m.role === "tool");
    expect(toolMessages).toHaveLength(3);
    expect(toolMessages[0].content).toContain("Invalid JSON");
    expect(toolMessages[1].content).toContain("Unknown tool");
    expect(toolMessages[2].content).toContain("Missing required argument");
    expect(toolMessages[2].content).toContain("path");
  });

  it("delivers tool-originated screenshot evidence to a vision-capable model as an image", async () => {
    const llm = scriptedLLM([
      { calls: [{ name: "capture" }] },
      { text: "I inspected the screenshot." },
    ]);
    const registry = new ToolRegistry();
    registry.register(tool({
      name: "capture",
      execute: () => ({
        kind: "engine_tool_result",
        content: "Desktop screenshot captured (64x32).",
        imageUrls: ["data:image/png;base64,iVBORw0KGgo="],
      }),
    }));
    const engine = new AgentEngine({
      llm: { ...llm.client, supportsVision: true },
      tools: registry,
      systemPromptEnabled: false,
    });

    const result = await engine.run({ history: user("inspect the current screen") });
    expect(result.status).toBe("completed");
    const messages = llm.requests[1].messages;
    expect(messages.find((message) => message.role === "tool")?.content).toBe("Desktop screenshot captured (64x32).");
    expect(messages.find((message) => message.role === "user" && message.image_urls?.length)?.image_urls)
      .toEqual(["data:image/png;base64,iVBORw0KGgo="]);
    expect(JSON.stringify(messages.filter((message) => message.role === "tool"))).not.toContain("iVBORw0KGgo=");
  });

  it("does not claim a screenshot was visually delivered to a model without vision", async () => {
    const llm = scriptedLLM([
      { calls: [{ name: "capture" }] },
      { text: "The selected model cannot inspect images." },
    ]);
    const registry = new ToolRegistry();
    registry.register(tool({
      name: "capture",
      execute: () => ({
        kind: "engine_tool_result",
        content: "Desktop screenshot captured (64x32).",
        imageUrls: ["data:image/png;base64,iVBORw0KGgo="],
      }),
    }));
    const engine = new AgentEngine({
      llm: { ...llm.client, supportsVision: false },
      tools: registry,
      systemPromptEnabled: false,
    });

    const result = await engine.run({ history: user("inspect the current screen") });
    expect(result.status).toBe("completed");
    const messages = llm.requests[1].messages;
    expect(messages.some((message) => message.image_urls?.length)).toBe(false);
    expect(messages.find((message) => message.role === "tool")?.content).toContain("does not advertise vision input");
  });

  it("does not send screenshot data when provider vision support is unknown", async () => {
    const llm = scriptedLLM([
      { calls: [{ name: "capture" }] },
      { text: "I cannot inspect the screenshot because provider capability is unknown." },
    ]);
    const registry = new ToolRegistry();
    registry.register(tool({
      name: "capture",
      execute: () => ({
        kind: "engine_tool_result",
        content: "Desktop screenshot captured.",
        imageUrls: ["data:image/png;base64,iVBORw0KGgo="],
      }),
    }));
    const engine = new AgentEngine({ llm: llm.client, tools: registry, systemPromptEnabled: false });

    const result = await engine.run({ history: user("inspect the current screen") });
    expect(result.status).toBe("completed");
    const messages = llm.requests[1].messages;
    expect(messages.some((message) => message.image_urls?.length)).toBe(false);
    expect(messages.find((message) => message.role === "tool")?.content)
      .toContain("vision support for the configured provider could not be verified");
  });

  it("holds a required tool until the owner approves and records the approval id", async () => {
    const execute = jest.fn(async () => ({ deleted: true }));
    let resolveApproval!: (value: { approved: boolean; decidedBy: string; approvalId: string }) => void;
    let notifyApprovalRequested!: () => void;
    const approvalRequested = new Promise<void>((resolve) => { notifyApprovalRequested = resolve; });
    const gate: ApprovalGate = {
      request: jest.fn((_request, _signal, hooks) => new Promise<ApprovalDecision>((resolve) => {
        hooks?.onPending?.("apr_test", new Date(Date.now() + 60_000).toISOString());
        resolveApproval = resolve;
        notifyApprovalRequested();
      })),
    };
    const { engine } = setup(
      [{ calls: [{ name: "danger" }] }, { text: "Completed the requested operation." }],
      [tool({ name: "danger", risk: "destructive", execute, approval: "required" })],
      { approvals: gate },
    );
    const events: EngineEvent[] = [];
    const running = engine.run({ history: user("hi"), onEvent: (event) => events.push(event) });
    await approvalRequested;
    expect(execute).not.toHaveBeenCalled();
    expect(events.some((event) => event.type === "tool.call" && event.call.status === "awaiting_approval" && event.call.approvalId === "apr_test")).toBe(true);
    resolveApproval({ approved: true, decidedBy: "owner", approvalId: "apr_test" });
    const result = await running;
    expect(execute).toHaveBeenCalledTimes(1);
    expect(result.toolCalls[0]).toMatchObject({ status: "succeeded", approvalId: "apr_test" });
    expect(gate.request).toHaveBeenCalledTimes(1);
  });

  it("cancels while an approval request is pending without starting the tool", async () => {
    const controller = new AbortController();
    const execute = jest.fn();
    let started!: () => void;
    const pending = new Promise<void>((resolve) => { started = resolve; });
    const gate: ApprovalGate = {
      request: (_request, signal) => new Promise((resolve) => {
        started();
        signal?.addEventListener("abort", () => resolve({ approved: false, reason: "cancelled" }), { once: true });
      }),
    };
    const { engine } = setup([{ calls: [{ name: "danger" }] }],
      [tool({ name: "danger", risk: "destructive", execute, approval: "required" })], { approvals: gate });
    const running = engine.run({ history: user("do it"), signal: controller.signal });
    await pending;
    controller.abort();
    const result = await running;
    expect(execute).not.toHaveBeenCalled();
    expect(result.toolCalls[0].status).toBe("cancelled");
  });

  it("does not execute a required tool when the owner denies approval", async () => {
    const execute = jest.fn();
    const gate: ApprovalGate = { request: jest.fn(async (_request, _signal, hooks) => {
      hooks?.onPending?.("apr_denied", new Date(Date.now() + 60_000).toISOString());
      return { approved: false, reason: "Owner denied this action.", approvalId: "apr_denied" };
    }) };
    const { engine } = setup([{ calls: [{ name: "danger" }] }, { text: "The operation was not performed." }],
      [tool({ name: "danger", risk: "destructive", execute, approval: "required" })], { approvals: gate });
    const result = await engine.run({ history: user("do it") });
    expect(execute).not.toHaveBeenCalled();
    expect(result.toolCalls[0]).toMatchObject({ status: "denied", approvalId: "apr_denied" });
  });

  it("fails closed when approval is required but no approval service is available", async () => {
    const execute = jest.fn();
    const { engine, llm } = setup([{ calls: [{ name: "danger" }] }, { text: "Approval service is unavailable." }],
      [tool({ name: "danger", risk: "destructive", execute, approval: "required" })]);
    const result = await engine.run({ history: user("do it") });
    expect(execute).not.toHaveBeenCalled();
    expect(result.toolCalls[0].status).toBe("blocked");
    expect(String(llm.requests[1].messages.find((message) => message.role === "tool")?.content)).toContain("approval service is unavailable");
  });

  it("emits sanitized security audit events for tool execution", async () => {
    const execute = jest.fn(async () => ({ ok: true }));
    const audit = jest.fn();
    const { engine } = setup(
      [{ calls: [{ name: "safe_read" }] }, { text: "Done." }],
      [tool({ name: "safe_read", risk: "read", execute })],
      { logger: audit },
    );
    await engine.run({ history: user("read status") });
    const events = audit.mock.calls.map(([name]) => name);
    expect(events).toContain("security.tool_execution_started");
    expect(events).toContain("security.tool_execution_completed");
    for (const [, details] of audit.mock.calls) {
      expect(details).not.toHaveProperty("arguments");
      expect(details).not.toHaveProperty("input");
      expect(details).not.toHaveProperty("output");
    }
  });

  it("uses Turbo to avoid a redundant verifier call for read-only evidence", async () => {
    const { engine, llm } = setup(
      [{ calls: [{ name: "safe_read" }] }, { text: "The requested information was found." }],
      [tool({ name: "safe_read", risk: "read", execute: async () => ({ value: "observed" }) })],
      { turboMode: true, verifyActions: true },
    );
    const result = await engine.run({ history: user("read the status") });
    expect(result.status).toBe("completed");
    expect(llm.requests).toHaveLength(2);
  });

  it("keeps destructive approval required even when autonomous policy allows it", async () => {
    const execute = jest.fn();
    const gate: ApprovalGate = { request: jest.fn(async () => ({ approved: false, reason: "pending owner decision" })) };
    const { engine } = setup([{ calls: [{ name: "danger" }] }, { text: "Not approved." }],
      [tool({ name: "danger", risk: "destructive", execute, approval: "required" })], { approvals: gate, turboMode: true });
    const result = await engine.run({ history: user("do it"), approvalPolicy: { decide: () => ({ mode: "auto", reason: "autonomous allowlist" }) } });
    expect(gate.request).toHaveBeenCalledTimes(1);
    expect(execute).not.toHaveBeenCalled();
    expect(result.toolCalls[0].status).toBe("denied");
  });

  it("still enforces an explicit policy block without creating an approval request", async () => {
    const execute = jest.fn();
    const { engine, llm } = setup(
      [{ calls: [{ name: "write_it" }] }, { text: "The policy blocked that operation." }],
      [tool({ name: "write_it", risk: "config_write", execute })],
    );
    const result = await engine.run({ history: user("hi"), approvalPolicy: { decide: () => ({ mode: "block", reason: "policy denied" }) } });
    expect(execute).not.toHaveBeenCalled();
    expect(result.toolCalls[0].status).toBe("blocked");
    expect(llm.requests[1].messages.find((message) => message.role === "tool")?.content).toContain("policy denied");
  });

  it("blocks identical repeated calls and stops a stuck loop with a wrap-up answer", async () => {
    const execute = jest.fn(() => ({ same: true }));
    const { engine } = setup(
      [
        (messages) =>
          messages.some((m) => m.content?.toString().includes("Without calling any tools"))
            ? { text: "I was looping; here is what I know." }
            : { calls: [{ name: "spin", args: { a: 1 } }] },
      ],
      [tool({ name: "spin", execute, parameters: { type: "object", properties: { a: { type: "number" } } } })],
      { maxTurns: 60 },
    );
    const result = await engine.run({ history: user("hi") });
    expect(execute).toHaveBeenCalledTimes(2);
    expect(result.status).toBe("limit_reached");
    expect(result.error).toContain("loop");
    expect(result.finalText).toContain("looping");
    expect(result.turns).toBeLessThan(60);
  });

  it("enforces a cumulative token budget before executing additional tools", async () => {
    const execute = jest.fn(async () => ({ ok: true }));
    const { engine, llm } = setup(
      [
        { calls: [{ name: "step", args: { n: 1 } }] },
        { calls: [{ name: "step", args: { n: 2 } }] },
      ],
      [tool({ name: "step", execute, parameters: { type: "object", properties: { n: { type: "number" } } } })],
    );
    const result = await engine.run({ history: user("do bounded work"), maxTotalTokens: 20, maxCompletionTokens: 10 });
    expect(result.status).toBe("limit_reached");
    expect(result.error).toContain("Total-token budget");
    expect(execute).toHaveBeenCalledTimes(1);
    expect(llm.requests).toHaveLength(2);
    expect(llm.requests[1].options?.maxCompletionTokens).toBe(5);
  });

  it("estimates usage when a provider omits token metadata so budget enforcement stays active", async () => {
    const execute = jest.fn(async () => ({ ok: true }));
    const llm = {
      model: "usage-less-provider",
      async complete() {
        return { choices: [{ message: { role: "assistant", content: null, tool_calls: [{ id: "call-1", type: "function", function: { name: "step", arguments: "{}" } }] } }] };
      },
    };
    const registry = new ToolRegistry();
    registry.register(tool({ name: "step", execute }));
    const guarded = new AgentEngine({ llm: llm as never, tools: registry });
    const result = await guarded.run({ history: user("do not exceed budget"), maxTotalTokens: 1 });
    expect(result.usage.totalTokens).toBeGreaterThan(0);
    expect(result.status).toBe("limit_reached");
    expect(execute).not.toHaveBeenCalled();
  });

  it("enforces the turn limit and still produces a final answer", async () => {
    let n = 0;
    const { engine } = setup(
      [
        (messages) =>
          messages.some((m) => m.content?.toString().includes("Without calling any tools"))
            ? { text: "Summary of partial work." }
            : { calls: [{ name: "step", args: { n: n++ } }] },
      ],
      [tool({ name: "step", parameters: { type: "object", properties: { n: { type: "number" } } } })],
      { maxTurns: 3 },
    );
    const result = await engine.run({ history: user("hi") });
    expect(result.status).toBe("limit_reached");
    expect(result.turns).toBe(3);
    expect(result.finalText).toBe("Summary of partial work.");
  });

  it("resolves max tool iterations dynamically from the runtime setting", async () => {
    let limit = 2;
    const { engine, llm } = setup(
      [
        { calls: [{ name: "step", args: { n: 1 } }] },
        { calls: [{ name: "step", args: { n: 2 } }] },
        { text: "wrapped" },
      ],
      [tool({ name: "step" })],
      { maxTurns: () => limit },
    );
    const result = await engine.run({ history: user("do the task") });
    expect(result.status).toBe("limit_reached");
    expect(result.turns).toBe(2);
    expect(llm.requests).toHaveLength(3);
    limit = 5;
  });


  it("does not send tool schemas when they alone exceed the configured context window", async () => {
    const registry = new ToolRegistry();
    registry.register({
      name: "huge",
      description: "x".repeat(20_000),
      risk: "read",
      parameters: { type: "object", properties: {} },
      execute: async () => ({ ok: true }),
    });
    const requests: Array<{ options: Record<string, unknown> }> = [];
    const llm = {
      model: "test",
      complete: async (_messages: EngineMessage[], options: Record<string, unknown> = {}) => {
        requests.push({ options });
        if (requests.length === 1) return { choices: [{ message: { content: "done" } }], usage: {} };
        throw new Error("unexpected request");
      },
    };
    const engine = new AgentEngine({ llm, tools: registry, contextWindowTokens: 1024 });
    const result = await engine.run({ history: [{ role: "user", content: "task" }] });
    expect(result.status).toBe("completed");
    expect(requests).toHaveLength(1);
    // Oversized registries are replaced by compact discovery, never sent in full.
    expect(JSON.stringify(requests[0].options.tools ?? []).length).toBeLessThan(3_000);
  });
  it("enforces context window before every model request, including tool loops", async () => {
    const { engine, llm } = setup(
      [
        { calls: [{ name: "grow" }] },
        { calls: [{ name: "grow" }] },
        { text: "done" },
      ],
      [tool({ name: "grow", execute: () => ({ payload: "X".repeat(900) }) })],
      { contextWindowTokens: 512 },
    );
    const result = await engine.run({
      history: [
        { role: "user", content: "old question" },
        { role: "assistant", content: "old answer" },
        { role: "user", content: "new task" },
      ],
    });
    expect(result.status).toBe("completed");
    for (const request of llm.requests) {
      expect(estimateContext(request.messages, request.options?.tools ?? [])).toBeLessThanOrEqual(512);
    }
  });

  it("never invents answer text when the wrap-up call fails", async () => {
    let calls = 0;
    const { engine } = setup(
      [
        () => {
          calls += 1;
          return calls <= 2 ? { calls: [{ name: "step", args: { n: calls } }] } : { error: "provider down" };
        },
      ],
      [tool({ name: "step", parameters: { type: "object", properties: { n: { type: "number" } } } })],
      { maxTurns: 2 },
    );
    const events: EngineEvent[] = [];
    const result = await engine.run({ history: user("hi"), onEvent: (e) => events.push(e) });
    expect(result.status).toBe("limit_reached");
    expect(result.finalText).toBe("");
    expect(result.error).toContain("Step limit");
    expect(events.some((e) => e.type === "message.final")).toBe(false);
  });

  it("answers every tool call when the tool budget is exhausted mid-turn", async () => {
    const { engine, llm } = setup(
      [
        { calls: [{ name: "a", args: { i: 1 } }, { name: "a", args: { i: 2 } }, { name: "a", args: { i: 3 } }] },
        { text: "wrapped up" },
      ],
      [tool({ name: "a", parameters: { type: "object", properties: { i: { type: "number" } } } })],
      { maxToolCalls: 2 },
    );
    const result = await engine.run({ history: user("hi") });
    expect(result.status).toBe("limit_reached");
    const toolMessages = llm.requests[1].messages.filter((m) => m.role === "tool");
    expect(toolMessages).toHaveLength(3);
    expect(result.toolCalls.map((c) => c.status)).toEqual(["succeeded", "succeeded", "blocked"]);
  });

  it("times out a hanging tool and lets the model continue", async () => {
    const { engine } = setup(
      [{ calls: [{ name: "hang" }] }, { text: "tool timed out, sorry" }],
      [tool({ name: "hang", execute: () => new Promise(() => undefined) })],
      { toolTimeoutMs: 30 },
    );
    const result = await engine.run({ history: user("hi") });
    expect(result.toolCalls[0].status).toBe("failed");
    expect(result.toolCalls[0].error).toContain("timed out");
    expect(result.status).toBe("completed");
  });

  it("cancels a run while a tool is executing", async () => {
    const controller = new AbortController();
    const { engine } = setup(
      [{ calls: [{ name: "hang" }] }, { text: "never reached" }],
      [tool({ name: "hang", execute: () => new Promise(() => undefined) })],
    );
    const running = engine.run({ history: user("hi"), signal: controller.signal });
    setTimeout(() => controller.abort(), 30);
    const result = await running;
    expect(result.status).toBe("cancelled");
    expect(result.toolCalls[0].status).toBe("cancelled");
  });

  it("cancels a running tool when the user stops the autonomous run", async () => {
    let started!: () => void;
    const toolStarted = new Promise<void>((resolve) => { started = resolve; });
    const controller = new AbortController();
    const execute = jest.fn((_input: unknown, context: { signal: AbortSignal }) => new Promise((_resolve, reject) => {
      started();
      context.signal.addEventListener("abort", () => reject(new Error("tool cancelled")), { once: true });
    }));
    const { engine } = setup([{ calls: [{ name: "write_it" }] }], [tool({ name: "write_it", risk: "config_write", execute, approval: "auto" })]);
    const running = engine.run({ history: user("hi"), signal: controller.signal });
    await toolStarted;
    controller.abort();
    const result = await running;
    expect(result.status).toBe("cancelled");
    expect(result.toolCalls[0].status).toBe("cancelled");
  });

  it("fails clearly when no model is configured", async () => {
    const registry = new ToolRegistry();
    const engine = new AgentEngine({ llm: () => undefined, tools: registry });
    const result = await engine.run({ history: user("hi") });
    expect(result.status).toBe("failed");
    expect(result.error).toContain("No model is configured");
  });

  it("surfaces provider errors as a failed run", async () => {
    const { engine } = setup([{ error: "429 rate limited" }], []);
    const result = await engine.run({ history: user("hi") });
    expect(result.status).toBe("failed");
    expect(result.error).toContain("429");
  });

  it("redacts credential-shaped strings in tool output before the model sees them", async () => {
    const { engine, llm } = setup(
      [{ calls: [{ name: "leak" }] }, { text: "done" }],
      [tool({ name: "leak", execute: () => ({ key: "sk-abcdefghijklmnopqrstuvwxyz123456" }) })],
    );
    await engine.run({ history: user("hi") });
    const toolMessage = llm.requests[1].messages.find((m) => m.role === "tool");
    expect(toolMessage?.content).toContain("[REDACTED]");
    expect(toolMessage?.content).not.toContain("sk-abcdefghijkl");
  });

  it("reuses a completed side-effect result instead of re-executing beyond the duplicate limit", async () => {
    const write = jest.fn(() => ({ ok: true, value: "saved" }));
    const { engine } = setup(
      [
        { calls: [{ name: "write_once", args: { path: "out.txt", content: "hello" } }] },
        { calls: [{ name: "write_once", args: { path: "out.txt", content: "hello" } }] },
        { calls: [{ name: "write_once", args: { path: "out.txt", content: "hello" } }] },
        { calls: [{ name: "write_once", args: { path: "out.txt", content: "hello" } }] },
        { text: "done" },
      ],
      [tool({
        name: "write_once",
        risk: "config_write",
        approval: "auto",
        execute: write,
        parameters: { type: "object", properties: { path: { type: "string" }, content: { type: "string" } }, required: ["path", "content"] },
      })],
    );
    const result = await engine.run({ history: user("write it once") });
    expect(result.status).toBe("completed");
    expect(write).toHaveBeenCalledTimes(2);
    expect(result.toolCalls[2].status).toBe("succeeded");
    expect(result.toolCalls[3].status).toBe("succeeded");
  });

  it("clears duplicate counters after a state-changing tool succeeds", async () => {
    const read = jest.fn(() => ({ v: 1 }));
    const write = jest.fn(() => ({ ok: true }));
    const { engine } = setup(
      [
        { calls: [{ name: "read" }] },
        { calls: [{ name: "read" }] },
        { calls: [{ name: "write" }] },
        { calls: [{ name: "read" }] },
        { text: "done" },
      ],
      [tool({ name: "read", execute: read }), tool({ name: "write", risk: "config_write", approval: "auto", execute: write })],
    );
    const result = await engine.run({ history: user("hi") });
    expect(result.status).toBe("completed");
    expect(read).toHaveBeenCalledTimes(3);
  });

  it("runs without tools when allowTools is false", async () => {
    const { engine, llm } = setup([{ text: "plain" }], [tool({ name: "ping" })]);
    const result = await engine.run({ history: user("hi"), allowTools: false });
    expect(result.status).toBe("completed");
    expect(llm.requests[0].options?.tools).toBeUndefined();
  });

  describe("long-running tools and system notices", () => {
    it("a tool can opt out of the engine's per-call timeout (timeoutMs: 0)", async () => {
      const slow = tool({
        name: "slow",
        timeoutMs: 0,
        execute: (_input, ctx) =>
          new Promise((resolve, reject) => {
            ctx.signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
            setTimeout(() => resolve({ done: true }), 150);
          }),
      });
      const { engine } = setup([{ calls: [{ name: "slow" }] }, { text: "ok" }], [slow], { toolTimeoutMs: 40 });
      const result = await engine.run({ history: user("go") });
      expect(result.toolCalls[0].status).toBe("succeeded");
      expect(result.finalText).toBe("ok");
    });

    it("resolves a foreground tool timeout from its validated input", async () => {
      const slow = tool({
        name: "input_timed",
        risk: "config_write",
        approval: "auto",
        timeoutMsForInput: (input) => Number(input.timeoutMs ?? 10),
        parameters: { type: "object", properties: { timeoutMs: { type: "integer" } }, additionalProperties: false },
        execute: (_input, ctx) =>
          new Promise((_resolve, reject) => ctx.signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true })),
      });
      const { engine } = setup([{ calls: [{ name: "input_timed", args: { timeoutMs: 15 } }] }, { text: "finished" }], [slow], { toolTimeoutMs: 500 });
      const result = await engine.run({ history: user("run with a short timeout") });
      expect(result.toolCalls[0].status).toBe("failed");
      expect(result.toolCalls[0].error).toContain("may still be running or may have partially completed");
      expect(result.toolCalls[0].error).toContain("reconcile its current state");
    });

    it("a tool without an override is still stopped by the default tool timeout", async () => {
      const slow = tool({
        name: "slow",
        execute: (_input, ctx) =>
          new Promise((_resolve, reject) => ctx.signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true })),
      });
      const { engine } = setup([{ calls: [{ name: "slow" }] }, { text: "gave up" }], [slow], { toolTimeoutMs: 40 });
      const result = await engine.run({ history: user("go") });
      expect(result.toolCalls[0].status).toBe("failed");
    });

    it("delivers host notices to the model at the start of the next turn", async () => {
      const notices = [[], ["Command proc_1 finished successfully (exit code 0)."]];
      let call = 0;
      const { engine, llm } = setup([{ calls: [{ name: "ping" }] }, { text: "noted" }], [tool({ name: "ping" })], {
        notifications: () => notices[Math.min(call++, notices.length - 1)],
      });
      const events: EngineEvent[] = [];
      await engine.run({ history: user("start a build"), onEvent: (e) => events.push(e) });
      const second = llm.requests[1].messages;
      // The run ledger (a system message) is appended after the conversation.
      const last = second.filter((message) => message.role !== "system").at(-1)!;
      expect(last.role).toBe("user");
      expect(last.content).toContain("[system notice]");
      expect(last.content).toContain("proc_1 finished successfully");
      expect(llm.requests[0].messages.some((m) => String(m.content).includes("[system notice]"))).toBe(false);
      expect(events.some((e) => e.type === "system.notice")).toBe(true);
    });

    it("a failing notifications hook never breaks the run", async () => {
      const { engine } = setup([{ text: "fine" }], [tool({ name: "ping" })], {
        notifications: () => {
          throw new Error("boom");
        },
      });
      const result = await engine.run({ history: user("hi") });
      expect(result.status).toBe("completed");
    });
  });
});

describe("verify before report", () => {
  const write = tool({ name: "change_thing", risk: "config_write" });
  const read = tool({ name: "read_thing" });

  it("makes the model observe the result of a change before reporting", async () => {
    const { engine } = setup(
      [
        { calls: [{ name: "change_thing" }] },
        { text: "Done." },
        { calls: [{ name: "read_thing" }] },
        { text: "Verified." },
      ],
      [write, read],
      { verifyBeforeReport: true },
    );
    const result = await engine.run({ history: user("change it"), plan: false });
    expect(result.finalText).toBe("Verified.");
    expect(result.toolCalls.map((call) => call.name)).toEqual(["change_thing", "read_thing"]);
  });

  it("does not add a turn when the result was already observed", async () => {
    const { engine } = setup(
      [
        { calls: [{ name: "change_thing" }] },
        { calls: [{ name: "read_thing" }] },
        { text: "Verified." },
      ],
      [write, read],
      { verifyBeforeReport: true },
    );
    const result = await engine.run({ history: user("change it"), plan: false });
    expect(result.finalText).toBe("Verified.");
  });
});

describe("screen actions in the ReAct loop", () => {
  it("executes a repeated key press every time instead of reusing an old result", async () => {
    const execute = jest.fn(() => ({ ok: true }));
    const registry = new ToolRegistry();
    registry.register(tool({ name: "computer_hotkey", risk: "config_write", execute }));
    const press = () => ({ calls: [{ name: "computer_hotkey", args: {} }] });
    const llm = scriptedLLM([press(), press(), press(), press(), { text: "Done." }]);
    await new AgentEngine({ llm: llm.client, tools: registry }).run({ history: user("press tab four times") });
    expect(execute).toHaveBeenCalledTimes(4);
  });

  it("keeps tool answers together when screenshots are attached", async () => {
    const registry = new ToolRegistry();
    registry.register(tool({ name: "computer_screenshot", execute: () => ({ kind: "engine_tool_result", content: "shot", imageUrls: ["data:image/png;base64,AA=="] }) }));
    registry.register(tool({ name: "computer_list_windows", execute: () => ({ ok: true }) }));
    const llm = scriptedLLM([{ calls: [{ name: "computer_screenshot", args: {}, id: "a" }, { name: "computer_list_windows", args: {}, id: "b" }] }, { text: "Done." }]);
    (llm.client as { supportsVision?: boolean }).supportsVision = true;
    await new AgentEngine({ llm: llm.client, tools: registry, parallelToolCalls: false }).run({ history: user("look") });
    const messages = llm.requests[1].messages;
    const first = messages.findIndex((message) => message.role === "tool");
    expect(messages[first + 1].role).toBe("tool");
    expect(messages.some((message) => message.image_urls?.length)).toBe(true);
  });
});
