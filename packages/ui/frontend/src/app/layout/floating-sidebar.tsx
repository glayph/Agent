import { IconSparkles } from "@tabler/icons-react"
import { Link } from "@tanstack/react-router"
import * as React from "react"

import { useIsMobile } from "@/hooks/use-mobile"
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
  productName?: string
  statusLabel?: string
  href?: string
  tone?: "live" | "starting" | "stopped" | "error"
  onClick?: () => void
}

export interface FloatingSidebarProps {
  items: FloatingNavItem[]
  brandStatus?: FloatingSidebarBrandStatus
  mobileNavigationOpen?: boolean
  onMobileNavigationOpenChange?: (open: boolean) => void
  hideMobileBrand?: boolean
  activeFlyoutId?: string | null
  onFlyoutChange?: (id: string | null) => void
  className?: string
  ariaLabel?: string
}

// Same surface as the top bar: a unified themed pill with circular controls.
const PILL_SURFACE_CLASS =
  "rounded-full border border-[var(--leftbar-border)] bg-[var(--leftbar-bg)] text-[var(--leftbar-text)] shadow-xs backdrop-blur-md"

const MICRO_INTERACTION_CLASS =
  "transition-all duration-200 ease-out active:scale-95"

const FOCUS_RING_CLASS =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"

const INACTIVE_CARD_CLASS =
  "text-[var(--leftbar-item-text)] hover:text-[var(--leftbar-item-hover-text)] hover:bg-[var(--leftbar-item-hover-bg)]"

const ACTIVE_CARD_CLASS =
  "!bg-[var(--leftbar-item-active-bg)] !text-[var(--leftbar-item-active-text)] shadow-xs hover:opacity-90"

const STATUS_DOT_TONE_CLASS: Record<
  NonNullable<FloatingSidebarBrandStatus["tone"]>,
  string
> = {
  live: "bg-emerald-500 animate-pulse",
  starting: "bg-amber-500 animate-pulse",
  stopped: "bg-emerald-500/80 animate-pulse",
  error: "bg-rose-500 animate-pulse",
}

export function FloatingSidebar({
  items,
  brandStatus = { label: "Gateway Live", href: "/", tone: "live" },
  mobileNavigationOpen: controlledMobileNavigationOpen,
  onMobileNavigationOpenChange,
  hideMobileBrand = false,
  activeFlyoutId: controlledFlyoutId,
  onFlyoutChange,
  className,
  ariaLabel = "Primary navigation",
}: FloatingSidebarProps) {
  const [uncontrolledFlyoutId, setUncontrolledFlyoutId] = React.useState<
    string | null
  >(null)
  const [
    uncontrolledMobileNavigationOpen,
    setUncontrolledMobileNavigationOpen,
  ] = React.useState(false)
  const isMobile = useIsMobile()
  const mobileNavId = React.useId()
  const isControlled = controlledFlyoutId !== undefined
  const activeFlyoutId = isControlled
    ? controlledFlyoutId
    : uncontrolledFlyoutId
  const isMobileNavigationControlled =
    controlledMobileNavigationOpen !== undefined &&
    onMobileNavigationOpenChange !== undefined
  const mobileNavigationOpen = isMobileNavigationControlled
    ? controlledMobileNavigationOpen
    : uncontrolledMobileNavigationOpen

  const setMobileNavigationOpen = React.useCallback(
    (open: boolean) => {
      if (isMobileNavigationControlled) {
        onMobileNavigationOpenChange?.(open)
      } else {
        setUncontrolledMobileNavigationOpen(open)
      }
    },
    [isMobileNavigationControlled, onMobileNavigationOpenChange],
  )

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
        "floating-status-dot h-2.5 w-2.5 rounded-full transition-transform duration-200 ease-out group-hover:scale-125",
        STATUS_DOT_TONE_CLASS[tone],
      )}
      aria-hidden="true"
    />
  )

  const brandCardClasses = cn(
    "group relative flex size-8 items-center justify-center rounded-full",
    "floating-sidebar__brand-toggle",
    MICRO_INTERACTION_CLASS,
    FOCUS_RING_CLASS,
    INACTIVE_CARD_CLASS,
  )

  const brandContents = (
    <>
      <span className="floating-sidebar__logo-mark" aria-hidden="true">
        <IconSparkles className="size-5" stroke={1.8} />
      </span>
      <span className="floating-sidebar__status-corner" aria-hidden="true">
        {statusDot}
      </span>
    </>
  )

  const brandCard = isMobile ? (
    <button
      type="button"
      onClick={() => {
        setActiveFlyoutId(null)
        setMobileNavigationOpen(!mobileNavigationOpen)
      }}
      className={brandCardClasses}
      aria-label={brandStatus.label}
      title={brandStatus.label}
      aria-expanded={mobileNavigationOpen}
      aria-controls={mobileNavId}
      data-floating-brand="true"
    >
      {brandContents}
    </button>
  ) : brandStatus.onClick ? (
    <button
      type="button"
      onClick={() => {
        setActiveFlyoutId(null)
        brandStatus.onClick?.()
      }}
      className={brandCardClasses}
      aria-label={brandStatus.label}
      title={brandStatus.label}
      data-floating-brand="true"
    >
      {brandContents}
    </button>
  ) : (
    <Link
      to={brandStatus.href ?? "/"}
      onClick={() => setActiveFlyoutId(null)}
      className={brandCardClasses}
      aria-label={brandStatus.label}
      title={brandStatus.label}
      data-floating-brand="true"
    >
      {brandContents}
    </Link>
  )

  return (
    <>
      {isMobile && mobileNavigationOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/20 backdrop-blur-[1px] md:hidden"
          aria-hidden="true"
          onClick={() => {
            setActiveFlyoutId(null)
            setMobileNavigationOpen(false)
          }}
        />
      )}
    <aside
      aria-label={ariaLabel}
      data-floating-sidebar="true"
      data-mobile-collapsed={
        isMobile && !mobileNavigationOpen ? "true" : "false"
      }
      data-mobile-brand-hidden={isMobile && hideMobileBrand ? "true" : "false"}
      className={cn(
        "pointer-events-auto fixed top-3 left-3 z-40 flex flex-col items-center p-1 select-none sm:left-6",
        PILL_SURFACE_CLASS,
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

      {!(isMobile && hideMobileBrand) && (
        <Tooltip delayDuration={200}>
          <TooltipTrigger asChild>{brandCard}</TooltipTrigger>
          <TooltipContent side="right" sideOffset={8}>
            {brandStatus.label}
          </TooltipContent>
        </Tooltip>
      )}

      <nav
        id={mobileNavId}
        data-floating-sidebar-nav="true"
        aria-label={ariaLabel}
        aria-hidden={isMobile && !mobileNavigationOpen}
        inert={isMobile && !mobileNavigationOpen}
        className="floating-sidebar__nav relative flex flex-col items-center"
      >
        <ul className="flex flex-col items-center gap-1 pt-1">
          {items.map((item) => {
            const Icon = item.icon
            const hasSubMenu = Boolean(
              item.subMenu && item.subMenu.items.length > 0,
            )
            const isFlyoutOpen = hasSubMenu && activeFlyoutId === item.id
            const isActive = Boolean(item.isActive)

            const cardClasses = cn(
              "group relative flex size-8 items-center justify-center rounded-full",
              "floating-sidebar__item-control",
              MICRO_INTERACTION_CLASS,
              FOCUS_RING_CLASS,
              isActive ? ACTIVE_CARD_CLASS : INACTIVE_CARD_CLASS,
            )

            const iconElement = (
              <Icon
                className="h-[18px] w-[18px] shrink-0 transition-transform duration-200 ease-out group-hover:scale-110"
                aria-hidden="true"
              />
            )

            const trigger = hasSubMenu ? (
              <button
                type="button"
                onClick={() => setActiveFlyoutId(isFlyoutOpen ? null : item.id)}
                aria-label={item.label}
                aria-expanded={isFlyoutOpen}
                aria-haspopup="menu"
                aria-current={isActive ? "page" : undefined}
                data-active={isActive ? "true" : "false"}
                className={cardClasses}
              >
                {iconElement}
                <span className="floating-sidebar__item-label">
                  {item.label}
                </span>
              </button>
            ) : (
              <Link
                to={item.url ?? "/"}
                onClick={() => {
                  setActiveFlyoutId(null)
                  if (isMobile) setMobileNavigationOpen(false)
                }}
                aria-label={item.label}
                aria-current={isActive ? "page" : undefined}
                data-active={isActive ? "true" : "false"}
                className={cardClasses}
              >
                {iconElement}
                <span className="floating-sidebar__item-label">
                  {item.label}
                </span>
              </Link>
            )

            return (
              <li
                key={item.id}
                className={cn(
                  "floating-sidebar__item relative",
                  isFlyoutOpen && "z-50",
                )}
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
                    className="absolute top-0 left-12 z-50 w-48 max-w-[calc(100vw-4.5rem)] space-y-1 rounded-3xl border border-[var(--leftbar-border)] bg-[var(--leftbar-bg)] text-[var(--leftbar-text)] p-1.5 shadow-md backdrop-blur-md"
                  >
                    <div className="text-muted-foreground px-2 py-1 font-mono text-[10px] tracking-wider uppercase">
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
                            onClick={() => {
                              setActiveFlyoutId(null)
                              if (isMobile) setMobileNavigationOpen(false)
                            }}
                            aria-current={subItem.isActive ? "page" : undefined}
                            className={cn(
                              "flex w-full items-center gap-2 rounded-full px-3 py-1.5 text-xs font-medium transition-all duration-150 ease-out",
                              FOCUS_RING_CLASS,
                              subItem.isActive
                                ? "bg-[var(--leftbar-item-active-bg)] text-[var(--leftbar-item-active-text)] shadow-xs"
                                : "text-[var(--leftbar-item-text)] hover:bg-[var(--leftbar-item-hover-bg)] hover:text-[var(--leftbar-item-hover-text)]",
                            )}
                          >
                            {SubIcon && (
                              <SubIcon
                                className="h-3.5 w-3.5 shrink-0"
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
    </>
  )
}
