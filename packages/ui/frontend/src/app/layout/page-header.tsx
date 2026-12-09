import { IconSearch } from "@tabler/icons-react"
import { type ReactNode, useMemo } from "react"
import { useTranslation } from "react-i18next"

import { GlobalHeaderActions } from "@/app/layout/global-header-actions"
import { cn } from "@/lib/utils"
import { Button } from "@/shared/ui/button"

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
  const { t } = useTranslation()
  const TitleTag = titleLevel === 1 ? "h1" : "h2"
  const commandShortcut = useMemo(() => {
    if (typeof navigator === "undefined") return "Ctrl K"
    return /Mac|iPhone|iPad|iPod/i.test(navigator.platform) ? "Cmd K" : "Ctrl K"
  }, [])
  const openCommand = () => {
    window.dispatchEvent(new Event("Miki:command"))
  }

  return (
    <div
      data-page-header="true"
      className={cn(
        "flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200/80 pb-4 mb-4 shrink-0 dark:border-zinc-800/80",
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
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={openCommand}
          className="text-muted-foreground hover:text-foreground hidden size-8 rounded-md lg:inline-flex"
          aria-label={`${t("command.search")} (${commandShortcut})`}
          title={`${t("command.search")} (${commandShortcut})`}
        >
          <IconSearch className="size-4" />
        </Button>
        {children}
        <GlobalHeaderActions />
      </div>
    </div>
  )
}
