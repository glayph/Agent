import { IconChevronDown, IconX } from "@tabler/icons-react"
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
  desktopSidebarOpen?: boolean
  onDesktopSidebarOpenChange?: (open: boolean) => void
  hideMobileBrand?: boolean
  activeFlyoutId?: string | null
  onFlyoutChange?: (id: string | null) => void
  className?: string
  ariaLabel?: string
}

const FOCUS_RING_CLASS =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"

export function FloatingSidebar({
  items,
  brandStatus = { label: "Gateway Live", href: "/", tone: "live" },
  mobileNavigationOpen: controlledMobileNavigationOpen,
  onMobileNavigationOpenChange,
  desktopSidebarOpen = true,
  onDesktopSidebarOpenChange,
  hideMobileBrand = false,
  activeFlyoutId: controlledFlyoutId,
  onFlyoutChange,
  className,
  ariaLabel = "Primary navigation",
}: FloatingSidebarProps) {
  const [uncontrolledFlyoutId, setUncontrolledFlyoutId] = React.useState<string | null>(null)
  const [uncontrolledMobileNavigationOpen, setUncontrolledMobileNavigationOpen] = React.useState(false)
  const isMobile = useIsMobile()
  const mobileNavId = React.useId()
  const isFlyoutControlled = controlledFlyoutId !== undefined
  const activeFlyoutId = isFlyoutControlled ? controlledFlyoutId : uncontrolledFlyoutId
  const isMobileControlled = controlledMobileNavigationOpen !== undefined && onMobileNavigationOpenChange !== undefined
  const mobileNavigationOpen = isMobileControlled ? controlledMobileNavigationOpen : uncontrolledMobileNavigationOpen
  const setMobileNavigationOpen = React.useCallback(
    (open: boolean) => {
      if (isMobileControlled) onMobileNavigationOpenChange?.(open)
      else setUncontrolledMobileNavigationOpen(open)
    },
    [isMobileControlled, onMobileNavigationOpenChange],
  )

  const setActiveFlyoutId = React.useCallback(
    (next: string | null) => {
      if (!isFlyoutControlled) setUncontrolledFlyoutId(next)
      onFlyoutChange?.(next)
    },
    [isFlyoutControlled, onFlyoutChange],
  )

  React.useEffect(() => {
    if (!activeFlyoutId) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setActiveFlyoutId(null)
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [activeFlyoutId, setActiveFlyoutId])

  const renderItem = (item: FloatingNavItem) => {
    const Icon = item.icon
    const hasSubMenu = Boolean(item.subMenu?.items.length)
    const isOpen = hasSubMenu && activeFlyoutId === item.id
    const itemClass = cn(
      "group flex min-h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-[13px] font-medium transition-colors",
      FOCUS_RING_CLASS,
      item.isActive
        ? "bg-foreground text-background shadow-sm"
        : "text-muted-foreground hover:bg-muted/75 hover:text-foreground",
    )
    const icon = <Icon className="size-[17px] shrink-0" aria-hidden="true" />
    const content = hasSubMenu ? (
      <button
        type="button"
        onClick={() => setActiveFlyoutId(isOpen ? null : item.id)}
        aria-expanded={isOpen}
        aria-haspopup="menu"
        aria-current={item.isActive ? "page" : undefined}
        className={itemClass}
      >
        {icon}
        <span className="min-w-0 flex-1 truncate text-left">{item.label}</span>
        <IconChevronDown className={cn("size-3.5 transition-transform", isOpen && "rotate-180")} aria-hidden="true" />
      </button>
    ) : (
      <Link
        to={item.url ?? "/"}
        onClick={() => {
          setActiveFlyoutId(null)
          if (isMobile) setMobileNavigationOpen(false)
        }}
        aria-current={item.isActive ? "page" : undefined}
        className={itemClass}
      >
        {icon}
        <span className="min-w-0 flex-1 truncate text-left">{item.label}</span>
      </Link>
    )

    return (
      <li key={item.id} className="w-full">
        {isMobile ? content : <Tooltip delayDuration={250}><TooltipTrigger asChild>{content}</TooltipTrigger><TooltipContent side="right">{item.label}</TooltipContent></Tooltip>}
        {isOpen && item.subMenu && (
          <div role="menu" aria-label={item.subMenu.sectionLabel} className="mt-1 ml-4 space-y-0.5 border-l border-border/70 pl-3">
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
                  className={cn("flex min-h-9 items-center gap-2 rounded-lg px-2.5 text-xs transition-colors", FOCUS_RING_CLASS, subItem.isActive ? "bg-muted text-foreground" : "text-muted-foreground hover:bg-muted/60 hover:text-foreground")}
                >
                  {SubIcon && <SubIcon className="size-3.5 shrink-0" aria-hidden="true" />}
                  <span className="truncate">{subItem.label}</span>
                </Link>
              )
            })}
          </div>
        )}
      </li>
    )
  }

  return (
    <>
      {isMobile && mobileNavigationOpen && <div className="fixed inset-0 z-30 bg-black/25 backdrop-blur-[2px] md:hidden" aria-hidden="true" onClick={() => setMobileNavigationOpen(false)} />}
      {onDesktopSidebarOpenChange ? (
        <button
          type="button"
          onClick={() => onDesktopSidebarOpenChange(!desktopSidebarOpen)}
          aria-label={desktopSidebarOpen ? "Close sidebar" : "Open sidebar"}
          title={desktopSidebarOpen ? "Close sidebar" : "Open sidebar"}
          aria-expanded={desktopSidebarOpen}
          className={cn(
            "fixed top-3 z-50 hidden size-8 items-center justify-center rounded-full border border-border/70 bg-background/80 text-muted-foreground shadow-sm backdrop-blur-md transition-[left,background-color,color] hover:bg-muted hover:text-foreground md:inline-flex",
            desktopSidebarOpen ? "left-[12.25rem]" : "left-3",
            FOCUS_RING_CLASS,
          )}
        >
          <IconX className={cn("size-4 transition-transform", !desktopSidebarOpen && "rotate-45")} aria-hidden="true" />
        </button>
      ) : null}
      <aside
        aria-label={ariaLabel}
        data-floating-sidebar="true"
        data-mobile-collapsed={isMobile && !mobileNavigationOpen ? "true" : "false"}
        data-desktop-collapsed={!desktopSidebarOpen ? "true" : "false"}
        data-mobile-brand-hidden={isMobile && hideMobileBrand ? "true" : "false"}
        className={cn("fixed inset-y-0 left-0 z-40 flex w-[13.75rem] flex-col border-r border-border/70 bg-background/95 px-2 py-2 shadow-[8px_0_30px_rgba(15,23,42,0.035)] backdrop-blur-xl transition-transform duration-300 max-md:w-[min(70vw,16rem)] max-md:transition-transform max-md:duration-300", !isMobile && !desktopSidebarOpen && "md:-translate-x-full", isMobile && !mobileNavigationOpen && "max-md:-translate-x-full", className)}
      >
        {isMobile && mobileNavigationOpen ? (
          <button
            type="button"
            onClick={() => setMobileNavigationOpen(false)}
            aria-label="Close navigation"
            title="Close navigation"
            className={cn("absolute top-2 right-2 z-10 inline-flex size-8 items-center justify-center rounded-full border border-border/70 bg-transparent text-muted-foreground hover:bg-muted/70 hover:text-foreground", FOCUS_RING_CLASS)}
          >
            <IconX className="size-4" aria-hidden="true" />
          </button>
        ) : null}
        <nav id={mobileNavId} data-floating-sidebar-nav="true" aria-label={ariaLabel} aria-hidden={isMobile && !mobileNavigationOpen} inert={isMobile && !mobileNavigationOpen} className="min-h-0 flex-1 overflow-y-auto py-2.5 max-md:pt-12">
          <ul className="space-y-0.5">{items.map(renderItem)}</ul>
        </nav>
      </aside>
    </>
  )
}
