import {
  IconAlertTriangle,
  IconCheck,
  IconClock,
  IconEyeCheck,
  IconLoader2,
  IconRefresh,
} from "@tabler/icons-react"
import { memo } from "react"

import { NODE_ICON_REGISTRY, NODE_TYPE_ICON } from "./node-visuals.constants"
import type { MonitorNodeStatus, MonitorNodeType } from "./store"

export const StatusIcon = memo(function StatusIcon({
  status,
  className = "size-3.5",
}: {
  status: MonitorNodeStatus
  className?: string
}) {
  switch (status) {
    case "running":
      return (
        <IconLoader2
          className={`${className} motion-safe:animate-spin`}
          aria-hidden="true"
        />
      )
    case "retrying":
      return (
        <IconRefresh
          className={`${className} motion-safe:animate-spin`}
          aria-hidden="true"
        />
      )
    case "completed":
      return <IconCheck className={className} aria-hidden="true" />
    case "failed":
      return <IconAlertTriangle className={className} aria-hidden="true" />
    case "needs_review":
      return <IconEyeCheck className={className} aria-hidden="true" />
    case "pending":
    default:
      return <IconClock className={className} aria-hidden="true" />
  }
})

export const NodeTypeIcon = memo(function NodeTypeIcon({
  type,
  iconKey,
  className = "size-4",
}: {
  type: MonitorNodeType
  iconKey?: string
  className?: string
}) {
  const Icon =
    (iconKey && NODE_ICON_REGISTRY[iconKey]) ||
    NODE_TYPE_ICON[type] ||
    NODE_TYPE_ICON.tool
  return <Icon className={className} aria-hidden="true" />
})
