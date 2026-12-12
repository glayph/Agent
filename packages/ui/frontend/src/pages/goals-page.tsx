import { IconRefresh, IconTarget } from "@tabler/icons-react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import { useTranslation } from "react-i18next"

import { createGoal, fetchGoals, updateGoal, type GoalStatus } from "@/api/goals"
import { PageHeader } from "@/app/layout/page-header"
import { Badge } from "@/shared/ui/badge"
import { Button } from "@/shared/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/shared/ui/card"
import { Input } from "@/shared/ui/input"
import { Label } from "@/shared/ui/label"

export function GoalsPage() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [objective, setObjective] = useState("")
  const [priority, setPriority] = useState(7)
  const [checkPath, setCheckPath] = useState("autonomy/goal-output.md")
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const goalsQuery = useQuery({
    queryKey: ["goals"],
    queryFn: fetchGoals,
    refetchInterval: 10_000,
  })

  const createMutation = useMutation({
    mutationFn: createGoal,
    onSuccess: () => {
      setObjective("")
      setErrorMsg(null)
      void queryClient.invalidateQueries({ queryKey: ["goals"] })
    },
    onError: (err) => {
      setErrorMsg(err instanceof Error ? err.message : String(err))
    },
  })

  const statusMutation = useMutation({
    mutationFn: ({ id, status }: { id: number; status: GoalStatus }) =>
      updateGoal(id, { status }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["goals"] })
    },
  })

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    const trimmed = objective.trim()
    if (!trimmed) return
    createMutation.mutate({
      objective: trimmed,
      priority,
      acceptance: {
        mode: "any",
        checks: checkPath.trim()
          ? [
              { type: "file_exists", path: checkPath.trim() },
              { type: "tool_called", name: "file_write", status: "succeeded" },
            ]
          : [{ type: "tool_called", name: "file_write", status: "succeeded" }],
      },
    })
  }

  const goals = goalsQuery.data?.goals ?? []

  return (
    <div className="flex h-full flex-col" data-miki-page="goals">
      <PageHeader title={t("navigation.goals", { defaultValue: "Persistent Goals" })}>
        <Button
          variant="outline"
          size="sm"
          onClick={() => void goalsQuery.refetch()}
          disabled={goalsQuery.isFetching}
          className="max-sm:size-8 max-sm:gap-0 max-sm:rounded-full max-sm:px-0"
          aria-label={t("common.refresh", { defaultValue: "Refresh" })}
          title={t("common.refresh", { defaultValue: "Refresh" })}
        >
          <IconRefresh className="size-4" />
          <span className="max-sm:hidden">
            {t("common.refresh", { defaultValue: "Refresh" })}
          </span>
        </Button>
      </PageHeader>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6 sm:py-6" data-miki-page-body="true">
        <div className="mx-auto w-full max-w-5xl space-y-6">
          <Card size="sm">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <IconTarget className="size-4" />
                {t("pages.goals.createTitle", { defaultValue: "Create Autonomous Goal" })}
              </CardTitle>
              <CardDescription>
                {t("pages.goals.description", {
                  defaultValue: "Create and monitor persistent autonomous goals tracked by GoalStore and AutonomousSupervisor.",
                })}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleSubmit} className="space-y-4">
                <div className="grid gap-4 md:grid-cols-12">
                  <div className="space-y-1.5 md:col-span-6">
                    <Label htmlFor="goal-objective">
                      {t("pages.goals.objectiveLabel", { defaultValue: "Goal objective" })}
                    </Label>
                    <Input
                      id="goal-objective"
                      type="text"
                      value={objective}
                      onChange={(e) => setObjective(e.target.value)}
                      placeholder={t("pages.goals.objectivePlaceholder", { defaultValue: "Enter goal objective..." })}
                    />
                  </div>
                  <div className="space-y-1.5 md:col-span-4">
                    <Label htmlFor="goal-check-path">
                      {t("pages.goals.checkPathLabel", { defaultValue: "Acceptance file path" })}
                    </Label>
                    <Input
                      id="goal-check-path"
                      type="text"
                      value={checkPath}
                      onChange={(e) => setCheckPath(e.target.value)}
                      placeholder="autonomy/goal-output.md"
                    />
                  </div>
                  <div className="space-y-1.5 md:col-span-2">
                    <Label htmlFor="goal-priority">
                      {t("pages.goals.priorityLabel", { defaultValue: "Priority (0-10)" })}
                    </Label>
                    <Input
                      id="goal-priority"
                      type="number"
                      min={0}
                      max={10}
                      value={priority}
                      onChange={(e) => setPriority(Number(e.target.value))}
                    />
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  {errorMsg ? (
                    <p role="alert" className="text-destructive text-sm">{errorMsg}</p>
                  ) : (
                    <span />
                  )}
                  <Button
                    type="submit"
                    disabled={createMutation.isPending || !objective.trim()}
                  >
                    {t("pages.goals.addGoal", { defaultValue: "Add Goal" })}
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>

          <div className="space-y-3">
            {goalsQuery.isLoading ? (
              <p className="text-muted-foreground text-sm">
                {t("pages.goals.loading", { defaultValue: "Loading goals..." })}
              </p>
            ) : goals.length === 0 ? (
              <div className="text-muted-foreground rounded-lg border border-dashed px-4 py-8 text-center text-sm">
                {t("pages.goals.empty", { defaultValue: "No persistent goals yet." })}
              </div>
            ) : (
              goals.map((goal) => (
                <Card key={goal.id} size="sm">
                  <CardContent className="flex flex-wrap items-start justify-between gap-4 pt-4">
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-muted-foreground font-mono text-xs">#{goal.id}</span>
                        <span className="font-medium break-words">{goal.title}</span>
                        <Badge variant="secondary">{goal.status}</Badge>
                        <Badge variant="outline">P{goal.priority}</Badge>
                      </div>
                      {goal.status_reason ? (
                        <p className="text-muted-foreground text-xs break-words">{goal.status_reason}</p>
                      ) : null}
                      <p className="text-muted-foreground text-xs">
                        {t("pages.goals.progress", { defaultValue: "Progress" })}: {Math.round(goal.progress * 100)}% ({goal.completed_steps}/{goal.total_steps}) · {t("pages.goals.source", { defaultValue: "Source" })}: {goal.source ?? "unknown"}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      {goal.status !== "cancelled" && goal.status !== "completed" ? (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={statusMutation.isPending}
                          onClick={() => statusMutation.mutate({ id: goal.id, status: "cancelled" })}
                        >
                          {t("common.cancel", { defaultValue: "Cancel" })}
                        </Button>
                      ) : null}
                    </div>
                  </CardContent>
                </Card>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
