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

  const isPluginSurface = [
    "/plugins",
    "/models",
    "/channels",
    "/agent/monitor",
    "/agent/skills",
    "/agent/tools",
    "/agent/activity",
    "/memory",
    "/goals",
    "/drive",
    "/config",
    "/health",
  ].some((path) => pathname === path || pathname.startsWith(`${path}/`))
  const normalizedPath = pathname.length > 1 && pathname.endsWith("/") ? pathname.slice(0, -1) : pathname
  const isChatPage = normalizedPath === "/" && !isPluginSurface

  return (
    <TooltipProvider delayDuration={150} skipDelayDuration={100}>
      <MobileNavigationProvider
        open={mobileNavigationOpen}
        onOpenChange={setMobileNavigationOpen}
      >
        <OfflineBanner />
        <div className="bg-background text-foreground relative flex h-dvh max-h-dvh min-h-0 w-full flex-col overflow-hidden">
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
                className={cn(
                  "transition-[padding] duration-250 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
                  desktopSidebarOpen ? "md:pl-[14.75rem]" : "md:pl-14",
                )}
              />
            ) : null}
            <main
              id="app-main"
              key={pathname}
              data-motion-surface="route"
              data-layout="route-content"
              className={cn(
                cn(
                  "relative z-10 flex min-h-0 min-w-0 w-full flex-1 flex-col overflow-y-auto bg-transparent pr-[max(0.75rem,env(safe-area-inset-right))] pb-0 pl-[max(0.75rem,env(safe-area-inset-left))] transition-[padding] duration-250 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none sm:pr-6",
                  desktopSidebarOpen ? "md:pl-[14.75rem]" : "md:pl-14",
                ),
                isChatPage ? "pt-1" : "pt-[max(0.75rem,env(safe-area-inset-top))]",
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
