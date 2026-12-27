import { useRouterState } from "@tanstack/react-router"
import { type ReactNode, Suspense, lazy, useEffect, useState } from "react"
import { Toaster } from "sonner"

import { AppBackground } from "@/app/layout/app-background"
import { AppSidebar } from "@/app/layout/app-sidebar"
import { FloatingTopBar } from "@/app/layout/floating-top-bar"
import { MobileNavigationProvider } from "@/app/layout/mobile-navigation-context"
import { cn } from "@/lib/utils"
import { OfflineBanner } from "@/shared/feedback/offline-banner"
import { RouteErrorBoundary } from "@/shared/feedback/route-error-boundary"
import { TooltipProvider } from "@/shared/ui/tooltip"

const AppCommandPalette = lazy(() =>
  import("@/shared/navigation/app-command-palette").then((module) => ({
    default: module.AppCommandPalette,
  })),
)

function DeferredCommandPalette() {
  const [enabled, setEnabled] = useState(false)
  const [initialOpen, setInitialOpen] = useState(false)

  useEffect(() => {
    if (enabled) return

    const enableAndOpen = () => {
      setInitialOpen(true)
      setEnabled(true)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault()
        enableAndOpen()
      }
    }

    window.addEventListener("keydown", onKeyDown)
    window.addEventListener("Miki:command", enableAndOpen)
    return () => {
      window.removeEventListener("keydown", onKeyDown)
      window.removeEventListener("Miki:command", enableAndOpen)
    }
  }, [enabled])

  if (!enabled) return null

  return (
    <Suspense fallback={null}>
      <AppCommandPalette initialOpen={initialOpen} />
    </Suspense>
  )
}

export function AppLayout({ children }: { children: ReactNode }) {
  const [isMobileViewport, setIsMobileViewport] = useState(false)
  const [mobileNavigationOpen, setMobileNavigationOpen] = useState(false)
  const [desktopSidebarOpen, setDesktopSidebarOpen] = useState(true)
  useEffect(() => {
    const media = window.matchMedia("(max-width: 767px)")
    const update = () => setIsMobileViewport(media.matches)
    update()
    media.addEventListener("change", update)
    return () => media.removeEventListener("change", update)
  }, [])

  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  })

  const isChatPage = pathname === "/"
  const isPluginSurface = [
    "/plugins",
    "/models",
    "/channels",
    "/agent/monitor",
    "/agent/skills",
    "/agent/tools",
    "/agent/activity",
    "/memory",
    "/config",
    "/health",
  ].some((path) => pathname === path || pathname.startsWith(`${path}/`))

  return (
    <TooltipProvider delayDuration={150} skipDelayDuration={100}>
      <MobileNavigationProvider
        open={mobileNavigationOpen}
        onOpenChange={setMobileNavigationOpen}
      >
        <OfflineBanner />
        <div className="bg-background text-foreground relative flex h-full min-h-0 w-full flex-col overflow-hidden">
          <a
            href="#app-main"
            className="border-border bg-card text-foreground focus-visible:ring-ring fixed top-2 left-2 z-[100] -translate-y-16 rounded-xl border px-3 py-2 text-xs font-medium shadow-md transition-transform focus-visible:translate-y-0 focus-visible:ring-2 focus-visible:outline-none"
          >
            Skip to main content
          </a>

          <AppSidebar
            mobileNavigationOpen={mobileNavigationOpen}
            onMobileNavigationOpenChange={setMobileNavigationOpen}
            desktopSidebarOpen={desktopSidebarOpen}
            onDesktopSidebarOpenChange={setDesktopSidebarOpen}
          />

          <div
            data-app-shell="content"
            data-plugin-surface={isPluginSurface ? "true" : undefined}
            data-layout="app-content"
            className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-transparent"
          >
            <AppBackground />
            {isChatPage ? (
              <FloatingTopBar
                user={{ name: "Miki" }}
                mobileNavigationOpen={mobileNavigationOpen}
                onMobileNavigationOpenChange={setMobileNavigationOpen}
              />
            ) : null}
            <main
              id="app-main"
              key={pathname}
              data-motion-surface="route"
              data-layout="route-content"
              className={cn(
                cn(
                  "relative z-10 flex min-h-0 w-full flex-1 flex-col overflow-y-auto bg-transparent pr-3 pb-0 pl-3 sm:pr-6",
                  desktopSidebarOpen ? "md:pl-[14.75rem]" : "md:pl-3",
                ),
                isChatPage ? "pt-1" : "pt-3",
              )}
            >
              <RouteErrorBoundary>{children}</RouteErrorBoundary>
            </main>
          </div>

        <DeferredCommandPalette />
        <Toaster
          position={isMobileViewport ? "top-center" : "bottom-right"}
          visibleToasts={2}
          duration={2800}
          closeButton
          offset={isMobileViewport ? "max(12px, env(safe-area-inset-top))" : 24}
          toastOptions={{
            className: "miki-lock-toast",
            style: { fontFamily: "inherit" },
          }}
        />
        </div>
      </MobileNavigationProvider>
    </TooltipProvider>
  )
}
