/** Lets the agent look back at what it did, what failed, and which approaches paid off. */
interface ReviewDb {
  prepare(sql: string): { all(...params: unknown[]): unknown[] }
}

const clip = (value: unknown, max: number) => String(value ?? "").replace(/\s+/g, " ").slice(0, max)

export function createActivityReviewTool(db: ReviewDb) {
  // A table that does not exist yet (fresh install) simply contributes nothing.
  const rows = (sql: string, limit: number): Array<Record<string, any>> => {
    try {
      return db.prepare(sql).all(limit) as Array<Record<string, any>>
    } catch {
      return []
    }
  }
  return {
    name: "activity_review",
    description:
      "Review your own past work: recent goal runs, chat turns with the tools they used, failures, and which approaches earned the best results. Use before repeating or continuing earlier work.",
    risk: "read" as const,
    approval: "auto" as const,
    parameters: {
      type: "object",
      properties: { limit: { type: "integer", minimum: 1, maximum: 30 } },
      additionalProperties: false,
    },
    execute(input: Record<string, unknown>) {
      const limit = typeof input.limit === "number" ? Math.max(1, Math.min(30, Math.trunc(input.limit))) : 10
      return {
        goal_runs: rows(
          "SELECT g.title, r.status, r.error, r.started_at FROM autonomy_goal_runs r JOIN pursue_goals g ON g.id = r.goal_id ORDER BY r.started_at DESC LIMIT ?",
          limit,
        ).map((run) => ({ goal: clip(run.title, 120), status: run.status, error: clip(run.error, 200), at: run.started_at })),
        goal_tool_calls: rows(
          "SELECT name, status, result_preview FROM autonomy_goal_tool_calls ORDER BY seq DESC LIMIT ?",
          limit,
        ).map((call) => ({ tool: call.name, status: call.status, ...(call.status === "succeeded" ? {} : { result: clip(call.result_preview, 160) }) })),
        chat_turns: rows(
          "SELECT content, status, tool_trace_json, created_at FROM chat_messages WHERE role = 'assistant' ORDER BY created_at DESC LIMIT ?",
          limit,
        ).map((turn) => {
          let tools: string[] = []
          try {
            tools = (JSON.parse(turn.tool_trace_json || "[]") as Array<Record<string, any>>).map((call) => `${call.name}:${call.status ?? "?"}`)
          } catch {
            tools = []
          }
          return { reply: clip(turn.content, 160), status: turn.status, tools, at: turn.created_at }
        }),
        approaches: rows(
          "SELECT action_key, COUNT(*) AS tries, ROUND(AVG(reward), 2) AS average_reward, SUM(CASE WHEN outcome = 'success' THEN 1 ELSE 0 END) AS successes FROM learning_experiences GROUP BY action_key ORDER BY tries DESC LIMIT ?",
          limit,
        ),
      }
    },
  }
}
