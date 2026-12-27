import { Handle, type NodeProps, Position } from "@xyflow/react"
import { AnimatePresence, motion } from "framer-motion"
import { memo, useMemo } from "react"

import {
  activityStatusLabel,
  activitySummary,
  activityTitle,
} from "@/features/monitor/activity-copy"
import { StatusIcon } from "@/features/monitor/node-visuals"
import {
  MONITOR_NODE_DIMENSIONS,
  NODE_ICON_REGISTRY,
  NODE_TYPE_ACCENT,
  NODE_TYPE_ICON,
  NODE_TYPE_LABEL,
  STATUS_COLOR,
  monitorNodeMotionTarget,
} from "@/features/monitor/node-visuals.constants"
import { type MonitorNode, toggleNodeUIState } from "@/features/monitor/store"
import { cn } from "@/lib/utils"

function formatDuration(ms?: number): string | null {
  if (!ms || ms < 0) return null
  if (ms < 1000) return `${Math.round(ms)}ms`
  return `${(ms / 1000).toFixed(1)}s`
}

function AgentNodeInner({ data }: NodeProps) {
  const node = (data as { node: MonitorNode }).node
  const Icon = NODE_ICON_REGISTRY[node.iconKey ?? ""] ?? NODE_TYPE_ICON[node.type]
  const accent = NODE_TYPE_ACCENT[node.type]
  const statusColor = STATUS_COLOR[node.status]
  const expanded = node.uiState === "expanded"
  const duration = useMemo(
    () => formatDuration(node.durationMs),
    [node.durationMs],
  )

  const isActive = node.status === "running" || node.status === "retrying"

  return (
    <div
      onDoubleClick={(e) => {
        e.stopPropagation()
        toggleNodeUIState(node.id)
      }}
      className="nodrag-target"
      style={{ cursor: "pointer" }}
    >
      <Handle
        id="target"
        type="target"
        position={Position.Left}
        style={{ background: accent, width: 8, height: 8, border: "none" }}
      />
      <Handle
        id="source"
        type="source"
        position={Position.Right}
        style={{ background: accent, width: 8, height: 8, border: "none" }}
      />

      <motion.div
        initial={{ opacity: 0, scale: 0.86, y: 10 }}
        transition={{ type: "spring", stiffness: 540, damping: 34, mass: 0.45 }}
        animate={monitorNodeMotionTarget(node.status, accent)}
        className={cn(
          "monitor-node-surface overflow-hidden rounded-xl border select-none",
          "font-sans",
        )}
        style={{
          width:
            MONITOR_NODE_DIMENSIONS[expanded ? "expanded" : "minimized"].width,
          height:
            MONITOR_NODE_DIMENSIONS[expanded ? "expanded" : "minimized"].height,
        }}
      >
        <AnimatePresence mode="wait" initial={false}>
          {expanded ? (
            <motion.div
              key="expanded"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.15 }}
              className="flex h-full flex-col"
            >
              {/* Title bar */}
              <div
                className="monitor-node-title flex items-center gap-2 px-3 py-2"
                style={{
                  background: `linear-gradient(90deg, ${accent}22, transparent)`,
                }}
              >
                <Icon size={13} style={{ color: accent }} />
                <span
                  className="monitor-node-title-text truncate text-[11px] font-semibold tracking-wide"
                  title={activityTitle(node)}
                >
                  {activityTitle(node)}
                </span>
                <span className="ml-auto shrink-0">
                  <StatusIcon status={node.status} className="size-[13px]" />
                </span>
              </div>

              {/* Body */}
              <div className="monitor-node-body flex flex-1 flex-col gap-1.5 overflow-hidden px-3 py-2 text-[10.5px] leading-tight">
                <div className="flex items-center justify-between">
                  <span className="monitor-node-label">Activity</span>
                  <span style={{ color: accent }}>
                    {node.displayName || NODE_TYPE_LABEL[node.type]}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="monitor-node-label">Status</span>
                  <span style={{ color: statusColor }} className="capitalize">
                    {activityStatusLabel(node.status)}
                  </span>
                </div>
                {duration && (
                  <div className="flex items-center justify-between">
                    <span className="monitor-node-label">Duration</span>
                    <span className="monitor-node-value">{duration}</span>
                  </div>
                )}
                {node.parallel && (
                  <div className="flex items-center justify-between">
                    <span className="monitor-node-label">Mode</span>
                    <span className="monitor-node-value">Parallel</span>
                  </div>
                )}
                <p
                  className={cn(
                    "mt-1 line-clamp-3 text-[11px] leading-4 break-words",
                    node.status === "failed"
                      ? "text-destructive/85"
                      : "monitor-node-summary",
                  )}
                >
                  {activitySummary(node)}
                </p>
              </div>

              {/* Progress bar for running state */}
              {isActive && (
                <div className="monitor-node-progress-track h-[2px] w-full overflow-hidden">
                  <motion.div
                    className="h-full"
                    style={{ background: accent }}
                    animate={{ x: ["-100%", "100%"] }}
                    transition={{
                      duration: 1.1,
                      repeat: Infinity,
                      ease: "linear",
                    }}
                  />
                </div>
              )}
            </motion.div>
          ) : (
            <motion.div
              key="minimized"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.15 }}
              className="relative flex h-full w-full items-center justify-center"
              title={node.label}
            >
              <Icon size={20} style={{ color: accent }} />
              <span className="absolute right-0.5 bottom-0.5">
                <StatusIcon status={node.status} className="size-[11px]" />
              </span>
              {isActive && (
                <motion.div
                  className="pointer-events-none absolute inset-0 rounded-xl"
                  style={{ border: `1px solid ${accent}` }}
                  animate={{ opacity: [0.15, 0.6, 0.15] }}
                  transition={{
                    duration: 1.6,
                    repeat: Infinity,
                    ease: "easeInOut",
                  }}
                />
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
    </div>
  )
}

export const AgentNode = memo(AgentNodeInner)
