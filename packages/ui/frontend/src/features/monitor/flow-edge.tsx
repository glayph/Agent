import { BaseEdge, getBezierPath, type EdgeProps } from "@xyflow/react"
import { memo } from "react"

function FlowEdgeInner({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  animated,
  selected,
}: EdgeProps) {
  const [edgePath] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
  })

  const isActive = Boolean(animated)
  const stroke = isActive || selected
    ? "var(--primary)"
    : "color-mix(in srgb, var(--muted-foreground) 45%, transparent)"

  return (
    <BaseEdge
      id={id}
      path={edgePath}
      className={isActive ? "monitor-edge-active" : undefined}
      style={{
        stroke,
        strokeWidth: selected ? 2.5 : isActive ? 2 : 1.5,
      }}
    />
  )
}

export const FlowEdge = memo(FlowEdgeInner)
