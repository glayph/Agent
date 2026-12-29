import { randomUUID } from "node:crypto";
import type {
  AgentPlan,
  EngineLLMClient,
  PlanStep,
} from "./types.js";
import { errorMessage, withBoundedSignal } from "./util.js";

/** Hard ceiling prevents accidental or adversarial mega-plans from consuming unbounded context. */
export const DEFAULT_MAX_PLAN_STEPS = 12;

const READ_ONLY_PARALLEL_TOOLS = new Set([
  "workspace_list",
  "file_info",
  "file_read",
  "workspace_search",
  "skill_list",
  "skill_search",
  "skill_read",
  "memory_search",
  "goal_status",
  "activity_review",
  "cron_list",
  "web_search",
]);

function newPlanId(): string {
  return `plan_${randomUUID().slice(0, 8)}`;
}

function buildPlan(
  goal: string,
  source: AgentPlan["source"],
  complexity: AgentPlan["complexity"],
  steps: Array<{ title: string; tool?: string; dependsOn?: number[] }>,
): AgentPlan {
  return {
    id: newPlanId(),
    goal,
    source,
    complexity,
    createdAt: new Date().toISOString(),
    steps: steps.map((step, index) => ({
      id: `s${index + 1}`,
      title: step.title,
      ...(step.tool ? { tool: step.tool } : {}),
      ...(step.dependsOn?.length
        ? {
            dependsOn: step.dependsOn
              .filter((dep) => Number.isInteger(dep) && dep >= 1 && dep <= index)
              .map((dep) => `s${dep}`),
          }
        : {}),
      status: "pending" as const,
    })),
  };
}

/**
 * Internal error-state plan used only when the planning model is unavailable or
 * returns an unusable reply. It never inspects the goal's wording: the whole
 * goal becomes one step and the agent's own LLM loop decides what to do.
 */
export function fallbackPlan(goal: string): AgentPlan {
  return buildPlan(goal, "heuristic", "simple", [
    { title: goal.trim().slice(0, 160) || "Handle the request" },
  ]);
}

function parseComplexity(text: string): AgentPlan["complexity"] | undefined {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return undefined;
  try {
    const value = (JSON.parse(text.slice(start, end + 1)) as { complexity?: unknown })
      ?.complexity;
    return value === "trivial" || value === "simple" || value === "multi_step"
      ? value
      : undefined;
  } catch {
    return undefined;
  }
}

/** Extract plan steps from a model reply; tolerant of code fences and prose around the JSON. */
export function parsePlanJson(
  text: string,
  knownTools: ReadonlySet<string>,
  maxSteps = DEFAULT_MAX_PLAN_STEPS,
): Array<{ title: string; tool?: string; dependsOn?: number[] }> | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
  const rawSteps = (parsed as { steps?: unknown })?.steps;
  if (!Array.isArray(rawSteps)) return null;
  const steps: Array<{ title: string; tool?: string; dependsOn?: number[] }> = [];
  const requestedLimit = Number.isFinite(maxSteps) ? Math.floor(maxSteps) : DEFAULT_MAX_PLAN_STEPS;
  const limit = Math.max(1, Math.min(DEFAULT_MAX_PLAN_STEPS, requestedLimit));
  for (const item of rawSteps) {
    if (steps.length >= limit) break;
    if (typeof item !== "string" && (!item || typeof item !== "object" || Array.isArray(item))) return null;
    const entry = typeof item === "string"
      ? undefined
      : item as { title?: unknown; tool?: unknown; depends_on?: unknown };
    const title = typeof item === "string"
      ? item
      : typeof entry?.title === "string" ? entry.title : "";
    if (!title.trim()) return null;

    let tool: string | undefined;
    if (entry && Object.prototype.hasOwnProperty.call(entry, "tool")) {
      if (entry.tool !== null && entry.tool !== undefined) {
        if (typeof entry.tool !== "string" || !knownTools.has(entry.tool)) return null;
        tool = entry.tool;
      }
    }

    let dependsOn: number[] | undefined;
    if (entry && Object.prototype.hasOwnProperty.call(entry, "depends_on")) {
      if (!Array.isArray(entry.depends_on)) return null;
      const dependencies = entry.depends_on as unknown[];
      const currentStep = steps.length + 1;
      if (dependencies.some((value) => !Number.isInteger(value) || (value as number) < 1 || (value as number) >= currentStep)) {
        return null;
      }
      if (new Set(dependencies).size !== dependencies.length) return null;
      dependsOn = dependencies as number[];
    }

    steps.push({
      title: title.trim().slice(0, 160),
      ...(tool ? { tool } : {}),
      ...(dependsOn !== undefined ? { dependsOn } : {}),
    });
  }
  return steps.length ? steps : null;
}

export interface CreatePlanInput {
  goal: string;
  llm?: EngineLLMClient;
  toolNames: string[];
  toolDescriptions?: Array<{ name: string; description: string; parameters?: string[] }>;
  signal?: AbortSignal;
  maxSteps?: number;
  /** Retry once with a strict JSON schema repair prompt when the first reply is invalid. */
  repairInvalidReply?: boolean;
  /** Allow read-only steps with omitted depends_on to run in parallel instead of serializing them. */
  parallelizeUnspecifiedReads?: boolean;
  /** Called when the LLM planner fails and the fallback plan is used instead. */
  onFallback?: (reason: string) => void;
}

/**
 * Plans a goal. The model decides the necessary steps within a finite default
 * ceiling; callers may choose a smaller explicit ceiling, but never exceed the hard cap. Planner
 * failure falls back to the minimal internal fallback plan.
 */
export async function createPlan(input: CreatePlanInput): Promise<AgentPlan> {
  if (!input.llm) return fallbackPlan(input.goal);

  const requestedMaxSteps = input.maxSteps ?? DEFAULT_MAX_PLAN_STEPS;
  const maxSteps = Number.isFinite(requestedMaxSteps)
    ? Math.max(1, Math.min(DEFAULT_MAX_PLAN_STEPS, Math.floor(requestedMaxSteps)))
    : DEFAULT_MAX_PLAN_STEPS;
  const stepRange = Number.isFinite(maxSteps) ? `up to ${Math.max(1, Math.floor(maxSteps))}` : `as many as the goal requires`;
  const bounded = withBoundedSignal(input.signal, 45_000);
  const knownTools = new Set(input.toolNames);
  try {
    const systemPrompt =
      `You are the planning module of an autonomous agent. Understand what the goal requires, then break it into ${stepRange} concrete steps and identify dependencies so independent work can run in parallel. Never omit necessary work merely to keep the plan short. Use a single step when the request needs only one action or a direct conversational answer. ` +
      `Reply with ONLY a JSON object: {"steps":[{"title":"short imperative step","tool":"tool name or null","depends_on":[1,2]}]}. ` +
      `depends_on uses 1-based step numbers and may be [] for an independent step. Do not invent dependencies; add one when the step needs another step's result. ` +
      `Available tool names: ${input.toolNames.join(", ") || "none"}. Use null when no tool is needed. ` +
      `Capability catalogue: ${JSON.stringify((input.toolDescriptions ?? []).map((tool) => ({ name: tool.name, description: tool.description.slice(0, 260), parameters: tool.parameters ?? [] })))}. ` +
      `Use the descriptions and required inputs to identify a genuinely suitable tool; do not infer suitability from tool names alone. If no tool is suitable, use null.`;

    const response = await input.llm.complete(
      [
        { role: "system", content: systemPrompt },
        { role: "user", content: input.goal },
      ],
      { json: true, toolChoice: "none", signal: bounded.signal },
    );
    let text = response.choices?.[0]?.message?.content;
    let steps = parsePlanJson(typeof text === "string" ? text : "", knownTools, maxSteps);
    if (!steps && input.repairInvalidReply && !bounded.signal.aborted) {
      const repairResponse = await input.llm.complete(
        [
          { role: "system", content: systemPrompt },
          { role: "user", content: input.goal },
          { role: "assistant", content: typeof text === "string" ? text : "" },
          {
            role: "user",
            content: `Your previous reply was not valid plan JSON or referenced an unknown tool. Reply with ONLY valid JSON matching {"steps":[{"title":"...","tool":null,"depends_on":[]}]} using ONLY tools from: ${input.toolNames.join(", ") || "none"}.`,
          },
        ],
        { json: true, toolChoice: "none", signal: bounded.signal },
      );
      text = repairResponse.choices?.[0]?.message?.content;
      steps = parsePlanJson(typeof text === "string" ? text : "", knownTools, maxSteps);
    }
    if (steps && steps.length >= 1) {
      // Missing dependency metadata is not the same as an explicit empty list.
      // Default each unspecified step to the prior step so partial model metadata
      // cannot accidentally make dependent work run in parallel, unless parallelizeUnspecifiedReads
      // is enabled for read-only steps. Explicit [] remains independent.
      const normalizedSteps = steps.length > 1
        ? steps.map((step, index) => {
            if (step.dependsOn !== undefined || index === 0) return step;
            if (input.parallelizeUnspecifiedReads && step.tool && READ_ONLY_PARALLEL_TOOLS.has(step.tool)) {
              return { ...step, dependsOn: [] };
            }
            return { ...step, dependsOn: Array.from({ length: index }, (_, priorIndex) => priorIndex + 1) };
          })
        : steps;
      const complexity =
        parseComplexity(typeof text === "string" ? text : "") ??
        (normalizedSteps.length > 1 ? "multi_step" : "simple");
      return buildPlan(input.goal, "llm", complexity, normalizedSteps);
    }
    input.onFallback?.("The planner reply did not contain valid steps.");
  } catch (error) {
    if (input.signal?.aborted) throw error;
    input.onFallback?.(errorMessage(error));
  } finally {
    bounded.cleanup();
  }
  return fallbackPlan(input.goal);
}

export function describePlan(plan: AgentPlan): string {
  return plan.steps
    .map(
      (step, index) =>
        `${index + 1}. ${step.title}${step.tool ? ` (tool: ${step.tool})` : ""}${step.dependsOn?.length ? ` [after: ${step.dependsOn.join(", ")}]` : ""}`,
    )
    .join("\n");
}

export type { PlanStep };

/** Steps a steered message may add to a running task. Bounded so one message cannot rewrite the plan. */
export const MAX_ADDED_PLAN_STEPS = 5;
export const MAX_ADDED_PLAN_STEP_CHARS = 200;

/** Keep only short, non-empty step titles from untrusted (model or client) input. */
export function sanitizeAddedSteps(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  return input
    .filter((title): title is string => typeof title === "string")
    .map((title) => title.trim().slice(0, MAX_ADDED_PLAN_STEP_CHARS))
    .filter((title) => title.length > 0)
    .slice(0, MAX_ADDED_PLAN_STEPS);
}

/**
 * Append pending steps to the run's plan. A missing or trivial plan becomes a multi-step plan
 * for the same goal. Existing steps keep their status, so finished work is not reopened.
 */
export function appendPlanSteps(plan: AgentPlan | undefined, goal: string, titles: string[], now: string): AgentPlan {
  const next: AgentPlan = plan
    ? structuredClone(plan)
    : { id: newPlanId(), goal, source: "llm", complexity: "multi_step", steps: [], createdAt: now };
  if (next.source === "none") {
    next.source = "llm";
    next.complexity = "multi_step";
  }
  const stamp = Date.now().toString(36);
  let previousStepId = next.steps.at(-1)?.id;
  // Steering can arrive repeatedly during a long run. Enforce the same hard ceiling
  // across the whole accumulated plan, not only per individual addition message.
  const remainingCapacity = Math.max(0, DEFAULT_MAX_PLAN_STEPS - next.steps.length);
  titles.slice(0, remainingCapacity).forEach((title, index) => {
    const id = `added_${stamp}_${index}`;
    next.steps.push({ id, title, ...(previousStepId ? { dependsOn: [previousStepId] } : {}), status: "pending" });
    previousStepId = id;
  });
  return next;
}
