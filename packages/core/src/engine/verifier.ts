import type { EngineLLMClient, EngineMessage } from "./types.js";
import { errorMessage, truncate, withBoundedSignal } from "./util.js";

export interface AnswerVerdict {
  /** True when the draft answer needs no change. */
  ok: boolean;
  /** Concrete problems the verifier found; empty when ok. */
  issues: string[];
}

export interface VerifyAnswerInput {
  llm: EngineLLMClient;
  goal: string;
  answer: string;
  /** Tool results gathered during the run, newest last. */
  messages: EngineMessage[];
  signal?: AbortSignal;
  maxEvidenceMessages?: number;
  maxEvidenceChars?: number;
  onError?: (reason: string) => void;
}

/** The newest tool outputs, trimmed, so the verifier can check claims against real evidence. */
export function buildEvidence(
  messages: EngineMessage[],
  maxMessages = 6,
  maxChars = 450,
): string {
  const tools = messages.filter((message) => message.role === "tool");
  if (tools.length <= maxMessages) {
    return tools
      .map((message) => `[${message.name ?? "tool"}] ${truncate(String(message.content ?? ""), maxChars)}`)
      .join("\n");
  }
  const recent = tools.slice(-maxMessages);
  const recentSet = new Set(recent);
  const criticalBudget = Math.max(1, Math.floor(maxMessages / 2));
  const earlierCritical = tools
    .filter((message) => !recentSet.has(message) && /("ok"\s*:\s*false|\[ACTION VERIFICATION:\s*(?:FAILED|NEEDS_MORE_EVIDENCE)|error|failed)/i.test(String(message.content ?? "")))
    .slice(-criticalBudget);
  const combined = [...earlierCritical, ...recent.slice(-(maxMessages - earlierCritical.length))];
  return combined
    .map((message) => `[${message.name ?? "tool"}] ${truncate(String(message.content ?? ""), maxChars)}`)
    .join("\n");
}

/** Tolerant parser: the model may wrap its JSON in prose or code fences. */
export function parseVerdict(text: string): AnswerVerdict | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
  const value = parsed as { ok?: unknown; issues?: unknown };
  if (typeof value?.ok !== "boolean") return null;
  const issues = Array.isArray(value.issues)
    ? value.issues
        .filter((issue): issue is string => typeof issue === "string" && issue.trim().length > 0)
        .map((issue) => issue.trim().slice(0, 300))
        .slice(0, 5)
    : [];
  // Never silently flip a negative verdict to ok; supply a fallback issue so the model can re-check.
  if (!value.ok && issues.length === 0) {
    return { ok: false, issues: ["The verifier flagged an issue without specific details."] };
  }
  return { ok: value.ok, issues: value.ok ? [] : issues };
}

/**
 * Asks the model to check its own draft against the request and the evidence.
 * Understanding is entirely the model's job: no wording of the request or the
 * answer is inspected here. Returns null when the check itself could not run
 * (the draft is then accepted as-is; verification never blocks an answer).
 */
export async function verifyAnswer(input: VerifyAnswerInput): Promise<AnswerVerdict | null> {
  const bounded = withBoundedSignal(input.signal, 45_000);
  try {
    const evidence = buildEvidence(input.messages, input.maxEvidenceMessages, input.maxEvidenceChars);
    const response = await input.llm.complete(
      [
        {
          role: "system",
          content:
            "Draft verifier: check the draft against the request and tool evidence for concrete errors (unsupported claims, hidden tool failures, missed requirements). A claim that something was done or works, with no tool evidence showing the result, is an unsupported claim. " +
            'Do not nitpick style. Reply ONLY JSON: {"ok":true|false,"issues":["short problem"]}.',
        },
        {
          role: "user",
          content: [
            `Request:\n${truncate(input.goal, 1_000)}`,
            `Tool evidence:\n${evidence || "(no tool output)"}`,
            `Draft:\n${truncate(input.answer, 2_500)}`,
          ].join("\n\n"),
        },
      ],
      { json: true, toolChoice: "none", temperature: 0, maxCompletionTokens: 250, signal: bounded.signal },
    );
    const text = response.choices?.[0]?.message?.content;
    const verdict = parseVerdict(typeof text === "string" ? text : "");
    if (!verdict) input.onError?.("The verifier reply was not valid JSON.");
    return verdict;
  } catch (error) {
    if (input.signal?.aborted) throw error;
    input.onError?.(errorMessage(error));
    return null;
  } finally {
    bounded.cleanup();
  }
}
