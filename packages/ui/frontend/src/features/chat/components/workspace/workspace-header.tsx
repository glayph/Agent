import { IconLoader2 } from "@tabler/icons-react"
import type { ReactNode } from "react"

import { cn } from "@/lib/utils"

import type { WorkspaceStatusPill, WorkspaceStatusTone } from "./types"

const statusDotClass: Record<WorkspaceStatusTone, string> = {
  neutral: "bg-zinc-400",
  success: "bg-emerald-500",
  warning: "bg-amber-500",
  info: "bg-sky-500",
}

interface WorkspaceHeaderProps {
  title: string
  subtitle?: string
  statuses: WorkspaceStatusPill[]
  controls?: ReactNode
  isWorking?: boolean
  workingLabel?: string
  onWorkingClick?: () => void
}

export function WorkspaceHeader({
  title,
  subtitle,
  statuses,
  controls,
  isWorking = false,
  workingLabel = "Agent is working",
  onWorkingClick,
}: WorkspaceHeaderProps) {
  const statusSummary = statuses.map((status) => status.label).join(", ")

  return (
    <div
      data-workspace-subbar="true"
      className="relative z-10 mb-2 flex shrink-0 items-center justify-between gap-2 rounded-xl border border-zinc-200/90 bg-white/90 px-3.5 py-2 shadow-xs backdrop-blur-md dark:border-zinc-800/90 dark:bg-zinc-900/90"
    >
      <div className="flex min-w-0 flex-1 items-center gap-2.5 overflow-hidden">
        <span className="min-w-0 shrink truncate text-sm font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">
          {title}
        </span>

        <div
          className="flex shrink-0 items-center gap-1 sm:hidden"
          role="group"
          aria-label={statusSummary}
          aria-live="polite"
          title={statusSummary}
        >
          {statuses.map((status) => {
            const dot = (
              <span
                aria-hidden="true"
                className={cn(
                  "size-1.5 rounded-full",
                  statusDotClass[status.tone ?? "neutral"],
                )}
              />
            )
            return status.onClick ? (
              <button
                key={status.label}
                type="button"
                className="rounded-full p-1 outline-none focus-visible:ring-2 focus-visible:ring-zinc-900"
                onClick={status.onClick}
                aria-label={status.label}
                title={status.label}
              >
                {dot}
              </button>
            ) : (
              <span
                key={status.label}
                aria-label={status.label}
                title={status.label}
              >
                {dot}
              </span>
            )
          })}
        </div>

        <div
          role="group"
          className="hidden min-w-0 items-center gap-1.5 overflow-hidden sm:flex"
          aria-label={statusSummary}
          aria-live="polite"
        >
          {statuses.map((status) => {
            const content = (
              <>
                <span
                  aria-hidden="true"
                  className={cn(
                    "size-1.5 shrink-0 rounded-full",
                    statusDotClass[status.tone ?? "neutral"],
                  )}
                />
                <span className="truncate">{status.label}</span>
              </>
            )
            const className =
              "inline-flex max-w-44 shrink items-center gap-1.5 rounded-full border border-zinc-200/80 bg-zinc-50/80 px-2.5 py-1 text-[11px] leading-none text-zinc-600 transition-colors dark:border-zinc-700/80 dark:bg-zinc-800/60 dark:text-zinc-300"
            return status.onClick ? (
              <button
                key={status.label}
                type="button"
                className={cn(
                  className,
                  "hover:bg-zinc-100 hover:text-zinc-900 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:ring-offset-1",
                )}
                onClick={status.onClick}
                aria-label={status.label}
                title={status.label}
              >
                {content}
              </button>
            ) : (
              <span
                key={status.label}
                className={className}
                aria-label={status.label}
                title={status.label}
              >
                {content}
              </span>
            )
          })}
          {subtitle ? <span className="sr-only">{subtitle}</span> : null}
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        {isWorking &&
          (onWorkingClick ? (
            <button
              type="button"
              data-testid="working-indicator"
              className="inline-flex size-7 items-center justify-center rounded-lg text-zinc-900 hover:bg-zinc-100 dark:text-zinc-100 dark:hover:bg-zinc-800 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900 motion-reduce:transition-none"
              onClick={onWorkingClick}
              aria-label={workingLabel}
              title={workingLabel}
            >
              <IconLoader2
                aria-hidden="true"
                className="size-3.5 motion-safe:animate-spin motion-reduce:animate-none"
              />
            </button>
          ) : (
            <span
              data-testid="working-indicator"
              className="inline-flex size-7 items-center justify-center text-zinc-900 dark:text-zinc-100"
              role="status"
              aria-label={workingLabel}
              title={workingLabel}
            >
              <IconLoader2
                aria-hidden="true"
                className="size-3.5 motion-safe:animate-spin motion-reduce:animate-none"
              />
            </span>
          ))}
        {controls}
      </div>
    </div>
  )
}
