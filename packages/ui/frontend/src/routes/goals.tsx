import { createFileRoute } from "@tanstack/react-router"

import { GoalsPage } from "@/pages/goals-page"

export const Route = createFileRoute("/goals")({
  component: GoalsPage,
})
