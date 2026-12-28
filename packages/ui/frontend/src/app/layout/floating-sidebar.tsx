import { IconChevronDown, IconX } from "@tabler/icons-react"
import { Link } from "@tanstack/react-router"
import * as React from "react"

import { useIsMobile } from "@/hooks/use-mobile"
import { cn } from "@/lib/utils"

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

/**
 * Clean, standard sidebar panel toggle SVG icon (inspired by modern macOS / ChatGPT / Linear sidebars).
 * Smoothly fills/dims the left panel indicator using GPU-friendly opacity transitions.
 */
function SidebarPanelIcon({ open, className }: { open: boolean; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={cn("size-[18px] shrink-0", className)}
      aria-hidden="true"
    >
      <rect x="3" y="4" width="18" height="16" rx="3.5" />
      <rect
        x="4.75"
        y="5.75"
        width="4.5"
        height="12.5"
        rx="1.5"
        fill="currentColor"
        stroke="none"
        className={cn(
          "transition-opacity duration-200 motion-reduce:transition-none",
          open ? "opacity-25" : "opacity-0",
        )}
      />
      <line x1="9.5" y1="4.5" x2="9.5" y2="19.5" />
      {open ? (
        <path d="M15.25 10l-2 2 2 2" />
      ) : (
        <path d="M13.25 10l2 2-2 2" />
      )}
    </svg>
  )
}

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

  const handleToggleDesktopSidebar = React.useCallback(() => {
    onDesktopSidebarOpenChange?.(!desktopSidebarOpen)
  }, [desktopSidebarOpen, onDesktopSidebarOpenChange])

  React.useEffect(() => {
    if (!activeFlyoutId) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setActiveFlyoutId(null)
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [activeFlyoutId, setActiveFlyoutId])

  const renderItem = React.useCallback(
    (item: FloatingNavItem) => {
      const Icon = item.icon
      const hasSubMenu = Boolean(item.subMenu?.items.length)
      const isOpen = hasSubMenu && activeFlyoutId === item.id
      const itemClass = cn(
        "group flex min-h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-[13px] font-medium transition-[background-color,color,transform] duration-150 ease-out active:scale-[0.985] motion-reduce:transition-none",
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
          <IconChevronDown
            className={cn(
              "size-3.5 transition-transform duration-200 ease-out motion-reduce:transition-none",
              isOpen && "rotate-180",
            )}
            aria-hidden="true"
          />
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
          {content}
          {hasSubMenu && item.subMenu && (
            <div
              className={cn(
                "grid transition-[grid-template-rows,opacity] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
                isOpen ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
              )}
              aria-hidden={!isOpen}
            >
              <div className="overflow-hidden">
                <div
                  role="menu"
                  aria-label={item.subMenu.sectionLabel}
                  className="mt-1 ml-4 space-y-0.5 border-l border-border/70 pl-3 pb-0.5"
                >
                  {item.subMenu.items.map((subItem) => {
                    const SubIcon = subItem.icon
                    return (
                      <Link
                        key={subItem.id}
                        to={subItem.url}
                        search={subItem.search}
                        role="menuitem"
                        tabIndex={isOpen ? undefined : -1}
                        onClick={() => {
                          setActiveFlyoutId(null)
                          if (isMobile) setMobileNavigationOpen(false)
                        }}
                        aria-current={subItem.isActive ? "page" : undefined}
                        className={cn(
                          "flex min-h-9 items-center gap-2 rounded-lg px-2.5 text-xs transition-colors duration-150 ease-out motion-reduce:transition-none",
                          FOCUS_RING_CLASS,
                          subItem.isActive
                            ? "bg-muted text-foreground"
                            : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                        )}
                      >
                        {SubIcon && <SubIcon className="size-3.5 shrink-0" aria-hidden="true" />}
                        <span className="truncate">{subItem.label}</span>
                      </Link>
                    )
                  })}
                </div>
              </div>
            </div>
          )}
        </li>
      )
    },
    [activeFlyoutId, isMobile, setActiveFlyoutId, setMobileNavigationOpen],
  )

  return (
    <>
      {isMobile && mobileNavigationOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/25 backdrop-blur-[2px] transition-opacity duration-200 motion-reduce:transition-none md:hidden"
          aria-hidden="true"
          onClick={() => setMobileNavigationOpen(false)}
        />
      )}

      {/* Reopen button appears ONLY when the desktop sidebar is collapsed. */}
      {onDesktopSidebarOpenChange && !desktopSidebarOpen ? (
        <button
          type="button"
          onClick={handleToggleDesktopSidebar}
          aria-label="Open sidebar"
          title="Open sidebar"
          aria-expanded={false}
          className={cn(
            "fixed top-3 left-3 z-50 hidden size-8 items-center justify-center rounded-lg border border-border/70 bg-background/85 text-muted-foreground shadow-sm backdrop-blur-md transition-[opacity,transform,background-color,color] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-muted hover:text-foreground active:scale-95 motion-reduce:transition-none md:inline-flex",
            FOCUS_RING_CLASS,
          )}
        >
          <SidebarPanelIcon open={false} />
        </button>
      ) : null}

      <aside
        aria-label={ariaLabel}
        aria-hidden={(isMobile && !mobileNavigationOpen) || (!isMobile && !desktopSidebarOpen)}
        inert={(isMobile && !mobileNavigationOpen) || (!isMobile && !desktopSidebarOpen)}
        data-floating-sidebar="true"
        data-mobile-collapsed={isMobile && !mobileNavigationOpen ? "true" : "false"}
        data-desktop-collapsed={!desktopSidebarOpen ? "true" : "false"}
        data-mobile-brand-hidden={isMobile && hideMobileBrand ? "true" : "false"}
        className={cn(
          "fixed inset-y-0 left-0 z-40 flex w-[13.75rem] flex-col border-r border-border/70 bg-background/95 px-2 py-2 shadow-[8px_0_30px_rgba(15,23,42,0.035)] backdrop-blur-xl will-change-transform transition-transform duration-250 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none max-md:w-[min(70vw,16rem)]",
          !isMobile && !desktopSidebarOpen && "md:-translate-x-full",
          isMobile && !mobileNavigationOpen && "max-md:-translate-x-full",
          className,
        )}
      >
        {/* Sidebar header with integrated open/close toggle icon inside the sidebar */}
        <div className="flex min-h-9 items-center justify-between px-1 pb-1.5">
          <span className="truncate px-1.5 text-xs font-semibold tracking-tight text-foreground/85">
            {brandStatus.productName || brandStatus.label}
          </span>
          {isMobile && mobileNavigationOpen ? (
            <button
              type="button"
              onClick={() => setMobileNavigationOpen(false)}
              aria-label="Close navigation"
              title="Close navigation"
              className={cn(
                "inline-flex size-8 items-center justify-center rounded-lg text-muted-foreground transition-colors duration-150 hover:bg-muted/70 hover:text-foreground active:scale-95 motion-reduce:transition-none",
                FOCUS_RING_CLASS,
              )}
            >
              <IconX className="size-4" aria-hidden="true" />
            </button>
          ) : onDesktopSidebarOpenChange && desktopSidebarOpen ? (
            <button
              type="button"
              onClick={handleToggleDesktopSidebar}
              aria-label="Close sidebar"
              title="Close sidebar"
              aria-expanded={desktopSidebarOpen}
              className={cn(
                "hidden size-8 items-center justify-center rounded-lg text-muted-foreground transition-colors duration-150 hover:bg-muted/70 hover:text-foreground active:scale-95 motion-reduce:transition-none md:inline-flex",
                FOCUS_RING_CLASS,
              )}
            >
              <SidebarPanelIcon open={desktopSidebarOpen} />
            </button>
          ) : null}
        </div>

        <nav
          id={mobileNavId}
          data-floating-sidebar-nav="true"
          aria-label={ariaLabel}
          aria-hidden={isMobile && !mobileNavigationOpen}
          inert={isMobile && !mobileNavigationOpen}
          className="min-h-0 flex-1 overflow-y-auto py-1.5"
        >
          <ul className="space-y-0.5">{items.map(renderItem)}</ul>
        </nav>
      </aside>
    </>
  )
}
