import { type ReactNode } from "react"

import { MobileNavTrigger } from "@/app/layout/mobile-navigation-context"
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
        "sticky top-0 z-20 mb-3 flex w-full shrink-0 items-center justify-between gap-3 bg-transparent select-none",
        className,
      )}
    >
      <div
        data-page-header-left="true"
        className={cn(
          "inline-flex h-10 min-w-0 max-w-full items-center gap-2.5 rounded-full border border-[var(--topbar-border)] bg-[var(--topbar-bg)] px-3.5 text-[var(--topbar-text)] shadow-xs backdrop-blur-md",
          leftClassName,
        )}
      >
        <MobileNavTrigger />
        <TitleTag
          data-page-title="true"
          className={cn(
            "min-w-0 truncate text-sm font-semibold tracking-tight text-[var(--topbar-text)] sm:text-base",
            titleClassName,
          )}
        >
          {title}
        </TitleTag>
        {titleExtra}
      </div>
      {hasActions ? (
        <div
          data-page-actions="true"
          className={cn(
            "inline-flex h-10 max-w-full shrink-0 items-center justify-end gap-1.5 overflow-x-auto rounded-full border border-[var(--topbar-border)] bg-[var(--topbar-bg)] p-1 text-xs whitespace-nowrap text-[var(--topbar-text)] shadow-xs backdrop-blur-md",
            rightClassName,
          )}
        >
          {children}
        </div>
      ) : null}
    </header>
  )
}
