import { type ReactNode } from "react"

import { MobileNavTrigger } from "@/app/layout/mobile-navigation-context"
import { cn } from "@/lib/utils"
import { InfoButton } from "@/shared/ui/info-button"

interface PageHeaderProps {
  title: string
  description?: string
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
  description,
  titleLevel = 1,
  titleExtra,
  children,
  className,
  leftClassName,
  rightClassName,
  titleClassName,
}: PageHeaderProps) {
  const TitleTag = titleLevel === 1 ? "h1" : "h2"
  const hasActions = Boolean(children)

  return (
    <header
      data-page-header="true"
      className={cn(
        "sticky top-0 z-20 mb-3 flex w-full shrink-0 flex-wrap items-center justify-between gap-2 bg-transparent select-none sm:flex-nowrap sm:gap-3",
        className,
      )}
    >
      <div
        data-page-header-left="true"
        className={cn(
          "relative z-30 inline-flex h-10 min-w-0 max-w-full items-center gap-2 rounded-full border border-[var(--topbar-border)] bg-[var(--topbar-bg)]/90 px-3.5 text-[var(--topbar-text)] shadow-xs backdrop-blur-md",
          leftClassName,
        )}
      >
        <MobileNavTrigger />
        <TitleTag
          data-page-title="true"
          className={cn(
            "min-w-0 truncate text-sm font-semibold tracking-tight text-[var(--topbar-text)] sm:text-[15px]",
            titleClassName,
          )}
        >
          {title}
        </TitleTag>
        {description ? <InfoButton content={description} label={`${title} info`} /> : null}
        {titleExtra}
      </div>
      {hasActions ? (
        <div
          data-page-actions="true"
          className={cn(
            "inline-flex min-h-10 max-w-full shrink-0 flex-wrap items-center justify-end gap-1.5 rounded-2xl border border-[var(--topbar-border)] bg-[var(--topbar-bg)]/90 p-1 text-xs text-[var(--topbar-text)] shadow-xs backdrop-blur-md sm:h-10 sm:flex-nowrap sm:overflow-visible sm:rounded-full sm:whitespace-nowrap",
            rightClassName,
          )}
        >
          {children}
        </div>
      ) : null}
    </header>
  )
}
