import type { GoalStore } from "../../../../api/goals-router.js";
import type { EngineTool } from "../../../../engine/types.js";

export interface GoalCompletionInput {
  objective: string;
  steps?: string[];
  context?: Record<string, unknown>;
  priority?: number;
}

export interface GoalCompletionResult {
  success: boolean;
  message: string;
  goalId?: number;
  status?: string;
  objective: string;
  steps: string[];
  context?: Record<string, unknown>;
}

/**
 * Goal Completion Skill — persists structured goals into GoalStore so
 * AutonomousSupervisor can track, execute, and verify them.
 */
export function createGoalCompletionExecutor(
  store?: GoalStore,
  onCreated?: (goalId: number) => void,
) {
  return async function executeGoalCompletion(
    input: GoalCompletionInput,
  ): Promise<GoalCompletionResult> {
    const objective = input.objective?.trim();
    if (!objective) {
      return {
        success: false,
        message: "Goal objective cannot be empty.",
        objective: "",
        steps: [],
      };
    }

    const steps = (input.steps ?? [])
      .map((s) => s.trim())
      .filter((s) => s.length > 0);

    if (store) {
      const created = store.create({
        title: objective,
        description: objective,
        priority: typeof input.priority === "number" ? input.priority : 7,
        steps: steps.length > 0 ? steps : undefined,
        context: input.context ?? null,
        source: "goal_completion_skill",
        acceptance: {
          mode: "any",
          checks: [
            { type: "tool_called", name: "file_write", status: "succeeded" },
            { type: "tool_called", name: "terminal_run", status: "succeeded" },
          ],
        },
        replaceExisting: false,
      });
      onCreated?.(created.id);
      return {
        success: true,
        message: `Persistent goal #${created.id} created (status: ${created.status}).`,
        goalId: created.id,
        status: created.status,
        objective: created.title,
        steps,
        context: input.context,
      };
    }

    return {
      success: false,
      message: "GoalStore is not attached; use goal_create or /goal in chat to persist goals.",
      objective,
      steps,
      context: input.context,
    };
  };
}

export const goalCompletionSkill = {
  name: "goal-completion",
  description:
    "Goal completion mode for multi-step, end-to-end task execution with GoalStore persistence.",
  execute: createGoalCompletionExecutor(),
};

export function createGoalCompletionTool(
  store: GoalStore,
  onCreated?: (goalId: number) => void,
): EngineTool {
  const exec = createGoalCompletionExecutor(store, onCreated);
  return {
    name: "goal_completion",
    description:
      "Enter goal completion mode and persist an end-to-end objective into GoalStore for autonomous tracking.",
    risk: "config_write",
    approval: "required",
    parameters: {
      type: "object",
      properties: {
        objective: { type: "string", description: "Clear, concrete objective to complete." },
        steps: { type: "array", items: { type: "string" }, description: "Optional breakdown steps." },
        priority: { type: "integer", minimum: 0, maximum: 10 },
        context: { type: "object" },
      },
      required: ["objective"],
      additionalProperties: false,
    },
    async execute(raw) {
      return exec({
        objective: String(raw.objective ?? ""),
        steps: Array.isArray(raw.steps) ? raw.steps.map(String) : undefined,
        priority: typeof raw.priority === "number" ? raw.priority : undefined,
        context: raw.context && typeof raw.context === "object" && !Array.isArray(raw.context)
          ? raw.context as Record<string, unknown>
          : undefined,
      });
    },
  };
}

export default goalCompletionSkill;
