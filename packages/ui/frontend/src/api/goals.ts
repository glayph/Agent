import { launcherFetch } from "./http"

export type GoalStatus =
  | "pending"
  | "active"
  | "awaiting_approval"
  | "completed"
  | "blocked"
  | "cancelled"

export interface GoalRow {
  id: number
  title: string
  description: string | null
  priority: number
  status: GoalStatus | string
  status_reason: string | null
  progress: number
  total_steps: number
  completed_steps: number
  source: string | null
  last_pursued_at: string | null
  created_at: string
  updated_at: string
}

export interface GoalsSnapshot {
  active: GoalRow | null
  goals: GoalRow[]
  summary: {
    hasActiveGoal: boolean
    activeGoalId: number | null
    progress: number
    completedSteps: number
    totalSteps: number
    nextStep: string | null
  }
}

export async function fetchGoals(): Promise<GoalsSnapshot> {
  const response = await launcherFetch("/api/goals")
  if (!response.ok) throw new Error(`Could not load goals (${response.status})`)
  return response.json() as Promise<GoalsSnapshot>
}

export async function createGoal(input: {
  objective: string
  description?: string
  priority?: number
  steps?: string[]
  replaceExisting?: boolean
  acceptance: {
    mode: "all" | "any"
    checks: Array<Record<string, unknown>>
  }
}): Promise<GoalsSnapshot> {
  const response = await launcherFetch("/api/goals", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  })
  if (!response.ok) throw new Error(`Could not create goal (${response.status})`)
  return response.json() as Promise<GoalsSnapshot>
}

export async function updateGoal(
  id: number,
  patch: { status?: GoalStatus; priority?: number },
): Promise<GoalsSnapshot> {
  const response = await launcherFetch(`/api/goals/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  })
  if (!response.ok) throw new Error(`Could not update goal (${response.status})`)
  return response.json() as Promise<GoalsSnapshot>
}
