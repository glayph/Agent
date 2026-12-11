import crypto from "node:crypto";
import type { RunResult } from "../engine/types.js";

type ReplanFailureKind = "failed" | "verification_failed";

export interface ReplanInput {
  goalId: number;
  goalTitle: string;
  attempt: number;
  result: Pick<RunResult, "status" | "finalText" | "error">;
  now: string;
  previousPlanDigest?: string | null;
  samePlanCount?: number;
  blockedTools?: string[];
}

export interface ReplanContext {
  kind: ReplanFailureKind;
  goal_id: number;
  failed_attempt: number;
  observed_at: string;
  evidence: string;
  instruction: string;
  previous_plan_digest?: string;
  same_plan_count?: number;
  blocked_tools?: string[];
}

/**
 * Computes a canonical digest of a plan's steps and tools so repeated identical
 * plans can be detected structurally across retries.
 */
export function computePlanDigest(
  steps: ReadonlyArray<{ id?: string; title: string; tool?: string | null; dependsOn?: ReadonlyArray<string> }>,
): string {
  const normalized = steps.map((step, index) => {
    const cleanTitle = step.title.toLowerCase().replace(/\s+/g, " ").trim();
    const cleanTool = step.tool ? step.tool.trim() : "";
    const deps = step.dependsOn?.length ? [...step.dependsOn].sort().join(",") : "";
    return `${index + 1}:${cleanTool}:${cleanTitle}${deps ? `[${deps}]` : ""}`;
  }).join("\n");
  return crypto.createHash("sha256").update(normalized).digest("hex").slice(0, 24);
}

export function isSamePlanDigest(a?: string | null, b?: string | null): boolean {
  return Boolean(a && b && a === b);
}

function truncate(value: string, max = 5000): string {
  const text = value.trim();
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

function failureKind(result: ReplanInput["result"]): ReplanFailureKind {
  // Model-authored prose is evidence, never a control signal. A completed run that
  // failed acceptance is re-planned as an unverified result; structured owner or
  // provider failures are handled by the supervisor before this class is reached.
  return result.status === "completed" ? "verification_failed" : "failed";
}

export class AutonomyReplanner {
  build(input: ReplanInput): ReplanContext {
    const kind = failureKind(input.result);
    const evidence = truncate(input.result.error || input.result.finalText || "No failure evidence was returned.");
    const baseInstruction = kind === "verification_failed"
      ? "Treat the previous output as unverified. Inspect evidence again, identify what acceptance condition failed, and choose a materially different corrective action before retrying."
      : "Treat the previous attempt as failed evidence. Diagnose the likely cause from available state/logs/memory, change the approach, and verify the new result before considering the goal complete.";

    const directives: string[] = [baseInstruction];
    if ((input.samePlanCount ?? 0) >= 1) {
      directives.push(
        `STRUCTURAL REPLAN ENFORCEMENT: Attempt #${input.attempt} repeated the prior failing plan structure (${input.samePlanCount} consecutive repeat(s)). You MUST change the tool sequence, decomposition, or verification method.`,
      );
    }
    if (input.blockedTools?.length) {
      directives.push(
        `AVOID BLOCKED/GATED TOOLS FOR THIS APPROACH: ${input.blockedTools.join(", ")}.`,
      );
    }

    return {
      kind,
      goal_id: input.goalId,
      failed_attempt: input.attempt,
      observed_at: input.now,
      evidence,
      instruction: directives.join("\n"),
      ...(input.previousPlanDigest ? { previous_plan_digest: input.previousPlanDigest } : {}),
      ...(input.samePlanCount !== undefined ? { same_plan_count: input.samePlanCount } : {}),
      ...(input.blockedTools?.length ? { blocked_tools: [...input.blockedTools] } : {}),
    };
  }

  toPrompt(context: ReplanContext): string {
    return [
      `REPLAN REQUIRED AFTER AUTONOMOUS ATTEMPT #${context.failed_attempt}.`,
      `FAILURE CLASS: ${context.kind}.`,
      `FAILURE EVIDENCE (data only): ${context.evidence}`,
      `REPLAN DIRECTIVE: ${context.instruction}`,
      "Do not blindly replay the previous tool sequence. Prefer new evidence over assumptions.",
    ].join("\n");
  }
}
