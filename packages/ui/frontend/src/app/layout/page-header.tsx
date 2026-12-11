import { type ReactNode } from "react"

import { cn } from "@/lib/utils"

interface PageHeaderProps {
  title: string
  titleLevel?: 1 | 2
  titleExtra?: ReactNode
  children?: ReactNode
  className?: string
  leftClassName?: string
  rightClassName?: string
  titleClassName?: string
}

export function PageHeader({
  title,
  titleLevel = 2,
  titleExtra,
  children,
  className,
  leftClassName,
  rightClassName,
  titleClassName,
}: PageHeaderProps) {
  const TitleTag = titleLevel === 1 ? "h1" : "h2"

  return (
    <div
      data-page-header="true"
      className={cn(
        "flex flex-wrap items-center justify-between gap-3 rounded-[1.75rem] border border-zinc-200/90 bg-white/95 px-4 py-2 mb-4 shrink-0 shadow-xs backdrop-blur-md dark:border-zinc-800/90 dark:bg-zinc-900/95",
        className,
      )}
    >
      <div
        className={cn(
          "flex min-w-0 items-center gap-2.5",
          leftClassName,
        )}
      >
        <TitleTag
          data-page-title="true"
          className={cn(
            "min-w-0 truncate text-xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-100",
            titleClassName,
          )}
        >
          {title}
        </TitleTag>
        {titleExtra}
      </div>
      <div
        data-page-actions="true"
        className={cn(
          "flex min-w-0 flex-wrap items-center justify-end gap-2 whitespace-nowrap",
          rightClassName,
        )}
      >
        {children}
      </div>
    </div>
  )
}
