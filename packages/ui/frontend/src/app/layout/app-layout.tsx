import { useRouterState } from "@tanstack/react-router"
import { type ReactNode, Suspense, lazy, useEffect, useMemo, useState } from "react"
import { useTranslation } from "react-i18next"
import { Toaster } from "sonner"

import { AppBackground } from "@/app/layout/app-background"
import { AppSidebar } from "@/app/layout/app-sidebar"
import { FloatingTopBar } from "@/app/layout/floating-top-bar"
import { OfflineBanner } from "@/shared/feedback/offline-banner"
import { RouteErrorBoundary } from "@/shared/feedback/route-error-boundary"
import { TooltipProvider } from "@/shared/ui/tooltip"
import { cn } from "@/lib/utils"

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

function useRouteBreadcrumb(pathname: string) {
  const { t } = useTranslation()

  return useMemo(() => {
    if (pathname === "/") {
      return {
        contextLabel: t("navigation.workspace_group", { defaultValue: "Workspace" }),
        contextHref: "/",
        activeLabel: t("navigation.chat", { defaultValue: "Chat" }),
      }
    }
    if (pathname.startsWith("/drive")) {
      return {
        contextLabel: t("navigation.workspace_group", { defaultValue: "Workspace" }),
        contextHref: "/",
        activeLabel: t("navigation.drive", { defaultValue: "Drive" }),
      }
    }
    if (pathname.startsWith("/memory")) {
      return {
        contextLabel: t("navigation.workspace_group", { defaultValue: "Workspace" }),
        contextHref: "/",
        activeLabel: t("navigation.memory", { defaultValue: "Memory" }),
      }
    }
    if (pathname.startsWith("/agent/monitor")) {
      return {
        contextLabel: t("navigation.agent_group", { defaultValue: "Agent" }),
        contextHref: "/agent/monitor",
        activeLabel: t("navigation.monitor", { defaultValue: "Monitor" }),
      }
    }
    if (pathname.startsWith("/agent/activity")) {
      return {
        contextLabel: t("navigation.agent_group", { defaultValue: "Agent" }),
        contextHref: "/agent/activity",
        activeLabel: t("navigation.activity", { defaultValue: "Activity" }),
      }
    }
    if (pathname.startsWith("/agent/skills")) {
      return {
        contextLabel: t("navigation.agent_group", { defaultValue: "Agent" }),
        contextHref: "/agent/skills",
        activeLabel: t("navigation.skills", { defaultValue: "Skills" }),
      }
    }
    if (pathname.startsWith("/agent/tools")) {
      return {
        contextLabel: t("navigation.agent_group", { defaultValue: "Agent" }),
        contextHref: "/agent/tools",
        activeLabel: t("navigation.tools", { defaultValue: "Tools" }),
      }
    }
    if (pathname.startsWith("/models")) {
      return {
        contextLabel: t("chat.workspace.gateway", { defaultValue: "Gateway" }),
        contextHref: "/",
        activeLabel: t("navigation.models", { defaultValue: "Models" }),
      }
    }
    if (pathname.startsWith("/channels")) {
      return {
        contextLabel: t("chat.workspace.gateway", { defaultValue: "Gateway" }),
        contextHref: "/",
        activeLabel: t("navigation.channels", { defaultValue: "Channels" }),
      }
    }
    if (pathname.startsWith("/plugins")) {
      return {
        contextLabel: t("chat.workspace.gateway", { defaultValue: "Gateway" }),
        contextHref: "/",
        activeLabel: t("navigation.plugins", { defaultValue: "Plugins" }),
      }
    }
    if (pathname.startsWith("/config")) {
      return {
        contextLabel: t("chat.workspace.gateway", { defaultValue: "Gateway" }),
        contextHref: "/",
        activeLabel: t("navigation.config", { defaultValue: "Config" }),
      }
    }
    if (pathname.startsWith("/health")) {
      return {
        contextLabel: t("chat.workspace.gateway", { defaultValue: "Gateway" }),
        contextHref: "/",
        activeLabel: t("navigation.health", { defaultValue: "Health" }),
      }
    }
    return {
      contextLabel: t("chat.workspace.gateway", { defaultValue: "Gateway" }),
      contextHref: "/",
      activeLabel: "Miki",
    }
  }, [pathname, t])
}

export function AppLayout({ children }: { children: ReactNode }) {
  const [isMobileViewport, setIsMobileViewport] = useState(false)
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
  const breadcrumb = useRouteBreadcrumb(pathname)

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
      <div className="bg-zinc-50/70 dark:bg-zinc-950 relative flex h-full min-h-0 w-full flex-col overflow-hidden">
        <a
          href="#app-main"
          className="bg-white text-zinc-900 dark:bg-zinc-900 dark:text-zinc-100 focus-visible:ring-zinc-900 fixed top-2 left-2 z-[100] -translate-y-16 rounded-xl border border-zinc-200 dark:border-zinc-800 px-3 py-2 text-xs font-medium shadow-md transition-transform focus-visible:translate-y-0 focus-visible:ring-2 focus-visible:outline-none"
        >
          Skip to main content
        </a>

        <AppSidebar />
        {isChatPage && (
          <FloatingTopBar
            contextLabel={breadcrumb.contextLabel}
            contextHref={breadcrumb.contextHref}
            activeLabel={breadcrumb.activeLabel}
            user={{ name: "Miki" }}
          />
        )}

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
              "relative z-10 flex flex-1 flex-col pl-16 sm:pl-20 pr-4 sm:pr-8 pb-6 w-full max-w-[1400px] mx-auto min-h-0 overflow-y-auto bg-transparent",
              isChatPage ? "pt-16" : "pt-4 sm:pt-6",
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
