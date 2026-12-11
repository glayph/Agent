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
        "sticky top-0 z-20 mb-3 flex min-h-10 shrink-0 flex-wrap items-center justify-between gap-2.5 rounded-full border border-[var(--topbar-border)] bg-[var(--topbar-bg)] px-3.5 py-1 text-[var(--topbar-text)] shadow-xs backdrop-blur-md",
        className,
      )}
    >
      <div
        className={cn(
          "flex min-w-0 items-center gap-2.5",
          leftClassName,
        )}
      >
        <MobileNavTrigger />
        <TitleTag
          data-page-title="true"
          className={cn(
            "min-w-0 truncate text-base font-semibold tracking-tight text-[var(--topbar-text)]",
            titleClassName,
          )}
        >
          {title}
        </TitleTag>
        {titleExtra}
      </div>
      {children ? (
        <div
          data-page-actions="true"
          className={cn(
            "flex min-w-0 flex-wrap items-center justify-end gap-1.5 whitespace-nowrap",
            rightClassName,
          )}
        >
          {children}
        </div>
      ) : null}
    </div>
  )
}
