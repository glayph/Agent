import { Link } from "@tanstack/react-router"
import * as React from "react"

import { cn } from "@/lib/utils"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/shared/ui/tooltip"

export interface FloatingNavSubItem {
  id: string
  label: string
  url: string
  search?: Record<string, string>
  icon?: React.ComponentType<{ className?: string }>
  isActive?: boolean
}

export interface FloatingNavSubMenu {
  sectionLabel: string
  items: FloatingNavSubItem[]
}

export interface FloatingNavItem {
  id: string
  label: string
  url?: string
  icon: React.ComponentType<{ className?: string }>
  isActive?: boolean
  subMenu?: FloatingNavSubMenu
}

export interface FloatingSidebarBrandStatus {
  label: string
  href?: string
  tone?: "live" | "starting" | "stopped" | "error"
  onClick?: () => void
}

export interface FloatingSidebarProps {
  items: FloatingNavItem[]
  brandStatus?: FloatingSidebarBrandStatus
  activeFlyoutId?: string | null
  onFlyoutChange?: (id: string | null) => void
  className?: string
  ariaLabel?: string
}

const FROSTED_CARD_CLASS =
  "bg-white/95 backdrop-blur-md border border-zinc-200/90 shadow-xs dark:bg-zinc-900/95 dark:border-zinc-800/90"

const MICRO_INTERACTION_CLASS =
  "transition-all duration-200 ease-out hover:scale-105 hover:-translate-y-0.5 active:scale-95 active:translate-y-0 hover:shadow-md hover:shadow-zinc-900/10 active:shadow-xs"

const FOCUS_RING_CLASS =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:ring-offset-2 dark:focus-visible:ring-zinc-100 dark:focus-visible:ring-offset-zinc-950"

const INACTIVE_CARD_CLASS =
  "text-zinc-600 hover:text-zinc-900 hover:bg-zinc-50 active:bg-zinc-100 dark:text-zinc-400 dark:hover:text-zinc-100 dark:hover:bg-zinc-800/80 dark:active:bg-zinc-800"

const ACTIVE_CARD_CLASS =
  "!bg-zinc-900 !text-white !border-zinc-900 !shadow-md hover:!bg-zinc-800 dark:!bg-zinc-100 dark:!text-zinc-900 dark:!border-zinc-100 dark:hover:!bg-white"

const STATUS_DOT_TONE_CLASS: Record<NonNullable<FloatingSidebarBrandStatus["tone"]>, string> = {
  live: "bg-emerald-500 animate-pulse",
  starting: "bg-amber-500 animate-pulse",
  stopped: "bg-emerald-500/80 animate-pulse",
  error: "bg-rose-500 animate-pulse",
}

export function FloatingSidebar({
  items,
  brandStatus = { label: "Gateway Live", href: "/", tone: "live" },
  activeFlyoutId: controlledFlyoutId,
  onFlyoutChange,
  className,
  ariaLabel = "Primary navigation",
}: FloatingSidebarProps) {
  const [uncontrolledFlyoutId, setUncontrolledFlyoutId] = React.useState<string | null>(null)
  const isControlled = controlledFlyoutId !== undefined
  const activeFlyoutId = isControlled ? controlledFlyoutId : uncontrolledFlyoutId

  const setActiveFlyoutId = React.useCallback(
    (next: string | null) => {
      if (!isControlled) {
        setUncontrolledFlyoutId(next)
      }
      onFlyoutChange?.(next)
    },
    [isControlled, onFlyoutChange],
  )

  React.useEffect(() => {
    if (!activeFlyoutId) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setActiveFlyoutId(null)
      }
    }
    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [activeFlyoutId, setActiveFlyoutId])

  const tone = brandStatus.tone ?? "live"
  const statusDot = (
    <span
      className={cn(
        "floating-status-dot w-2.5 h-2.5 rounded-full transition-transform duration-200 ease-out group-hover:scale-125",
        STATUS_DOT_TONE_CLASS[tone],
      )}
      aria-hidden="true"
    />
  )

  const brandCardClasses = cn(
    "group relative flex w-10 h-10 items-center justify-center rounded-xl",
    FROSTED_CARD_CLASS,
    MICRO_INTERACTION_CLASS,
    FOCUS_RING_CLASS,
    INACTIVE_CARD_CLASS,
  )

  const brandCard = brandStatus.onClick ? (
    <button
      type="button"
      onClick={() => {
        setActiveFlyoutId(null)
        brandStatus.onClick?.()
      }}
      className={brandCardClasses}
      aria-label={brandStatus.label}
      title={brandStatus.label}
    >
      {statusDot}
    </button>
  ) : (
    <Link
      to={brandStatus.href ?? "/"}
      onClick={() => setActiveFlyoutId(null)}
      className={brandCardClasses}
      aria-label={brandStatus.label}
      title={brandStatus.label}
    >
      {statusDot}
    </Link>
  )

  return (
    <aside
      aria-label={ariaLabel}
      data-floating-sidebar="true"
      className={cn(
        "fixed top-3 left-3 sm:left-4 z-40 flex flex-col items-center gap-2 pointer-events-auto select-none",
        className,
      )}
    >
      {activeFlyoutId !== null && (
        <div
          className="fixed inset-0 z-50 bg-transparent"
          aria-hidden="true"
          onClick={() => setActiveFlyoutId(null)}
        />
      )}

      <Tooltip delayDuration={200}>
        <TooltipTrigger asChild>{brandCard}</TooltipTrigger>
        <TooltipContent side="right" sideOffset={8}>
          {brandStatus.label}
        </TooltipContent>
      </Tooltip>

      <nav className="relative flex flex-col items-center gap-2" aria-label={ariaLabel}>
        <ul className="flex flex-col items-center gap-2">
          {items.map((item) => {
            const Icon = item.icon
            const hasSubMenu = Boolean(item.subMenu && item.subMenu.items.length > 0)
            const isFlyoutOpen = hasSubMenu && activeFlyoutId === item.id
            const isActive = Boolean(item.isActive)

            const cardClasses = cn(
              "group relative flex w-10 h-10 items-center justify-center rounded-xl",
              FROSTED_CARD_CLASS,
              MICRO_INTERACTION_CLASS,
              FOCUS_RING_CLASS,
              isActive ? ACTIVE_CARD_CLASS : INACTIVE_CARD_CLASS,
            )

            const iconElement = (
              <Icon
                className="w-[18px] h-[18px] shrink-0 transition-transform duration-200 ease-out group-hover:scale-110"
                aria-hidden="true"
              />
            )

            const trigger = hasSubMenu ? (
              <button
                type="button"
                onClick={() =>
                  setActiveFlyoutId(isFlyoutOpen ? null : item.id)
                }
                aria-label={item.label}
                aria-expanded={isFlyoutOpen}
                aria-haspopup="menu"
                aria-current={isActive ? "page" : undefined}
                data-active={isActive ? "true" : "false"}
                className={cardClasses}
              >
                {iconElement}
              </button>
            ) : (
              <Link
                to={item.url ?? "/"}
                onClick={() => setActiveFlyoutId(null)}
                aria-label={item.label}
                aria-current={isActive ? "page" : undefined}
                data-active={isActive ? "true" : "false"}
                className={cardClasses}
              >
                {iconElement}
              </Link>
            )

            return (
              <li
                key={item.id}
                className={cn("relative", isFlyoutOpen && "z-50")}
              >
                {isFlyoutOpen ? (
                  trigger
                ) : (
                  <Tooltip delayDuration={200}>
                    <TooltipTrigger asChild>{trigger}</TooltipTrigger>
                    <TooltipContent side="right" sideOffset={8}>
                      {item.label}
                    </TooltipContent>
                  </Tooltip>
                )}

                {isFlyoutOpen && item.subMenu && (
                  <div
                    role="menu"
                    aria-label={item.subMenu.sectionLabel}
                    className="absolute left-12 top-0 w-48 bg-white/95 backdrop-blur-md border border-zinc-200/90 rounded-xl shadow-xl p-1.5 space-y-1 z-50 dark:bg-zinc-900/95 dark:border-zinc-800/90"
                  >
                    <div className="px-2 py-1 text-[10px] font-mono uppercase tracking-wider text-zinc-400 dark:text-zinc-500">
                      {item.subMenu.sectionLabel}
                    </div>
                    <div className="space-y-0.5">
                      {item.subMenu.items.map((subItem) => {
                        const SubIcon = subItem.icon
                        return (
                          <Link
                            key={subItem.id}
                            to={subItem.url}
                            search={subItem.search}
                            role="menuitem"
                            onClick={() => setActiveFlyoutId(null)}
                            aria-current={subItem.isActive ? "page" : undefined}
                            className={cn(
                              "flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-all duration-150 ease-out hover:translate-x-0.5",
                              FOCUS_RING_CLASS,
                              subItem.isActive
                                ? "bg-zinc-900 text-white shadow-xs dark:bg-zinc-100 dark:text-zinc-900"
                                : "text-zinc-600 hover:text-zinc-900 hover:bg-zinc-100/80 dark:text-zinc-400 dark:hover:text-zinc-100 dark:hover:bg-zinc-800/80",
                            )}
                          >
                            {SubIcon && (
                              <SubIcon
                                className="w-3.5 h-3.5 shrink-0"
                                aria-hidden="true"
                              />
                            )}
                            <span className="truncate">{subItem.label}</span>
                          </Link>
                        )
                      })}
                    </div>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      </nav>
    </aside>
  )
}
