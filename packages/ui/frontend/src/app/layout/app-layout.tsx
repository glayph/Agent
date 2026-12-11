import { useRouterState } from "@tanstack/react-router"
import { type ReactNode, Suspense, lazy, useEffect, useState } from "react"
import { Toaster } from "sonner"

import { AppBackground } from "@/app/layout/app-background"
import { AppSidebar } from "@/app/layout/app-sidebar"
import { FloatingTopBar } from "@/app/layout/floating-top-bar"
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
    "/config",
    "/health",
  ].some((path) => pathname === path || pathname.startsWith(`${path}/`))

  return (
    <TooltipProvider delayDuration={150} skipDelayDuration={100}>
      <OfflineBanner />
      <div className="relative flex h-full min-h-0 w-full flex-col overflow-hidden bg-zinc-50/70 dark:bg-zinc-950">
        <a
          href="#app-main"
          className="fixed top-2 left-2 z-[100] -translate-y-16 rounded-xl border border-zinc-200 bg-white px-3 py-2 text-xs font-medium text-zinc-900 shadow-md transition-transform focus-visible:translate-y-0 focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:outline-none dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100"
        >
          Skip to main content
        </a>

        <AppSidebar
          mobileNavigationOpen={mobileNavigationOpen}
          onMobileNavigationOpenChange={setMobileNavigationOpen}
        />
        <FloatingTopBar
          user={{ name: "Miki" }}
          mobileNavigationOpen={mobileNavigationOpen}
          onMobileNavigationOpenChange={setMobileNavigationOpen}
        />

        <div
          data-app-shell="content"
          data-plugin-surface={isPluginSurface ? "true" : undefined}
          data-layout="app-content"
          className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-transparent"
        >
          <AppBackground />
          <main
            id="app-main"
            key={pathname}
            data-motion-surface="route"
            data-layout="route-content"
            className={cn(
              "relative z-10 mx-auto flex min-h-0 w-full max-w-[1400px] flex-1 flex-col overflow-y-auto bg-transparent pt-16 pr-4 pb-6 pl-4 sm:pr-8 md:pl-20",
            )}
          >
            <RouteErrorBoundary>{children}</RouteErrorBoundary>
          </main>
        </div>

        <DeferredCommandPalette />
        <Toaster
          position={isMobileViewport ? "top-center" : "bottom-right"}
          visibleToasts={3}
          duration={3500}
          closeButton
          offset={isMobileViewport ? "max(12px, env(safe-area-inset-top))" : 24}
          toastOptions={{
            style: { fontFamily: "inherit" },
          }}
        />
      </div>
    </TooltipProvider>
  )
}
