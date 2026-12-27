import {
  IconActivity,
  IconBrain,
  IconBroadcast,
  IconChartDots3,
  IconCode,
  IconEye,
  IconFolder,
  IconHeartRateMonitor,
  IconMessageCircle,
  IconPuzzle,
  IconSettings,
  IconSparkles,
  IconTarget,
  IconTool,
} from "@tabler/icons-react"
import { useRouterState } from "@tanstack/react-router"
import * as React from "react"
import { useTranslation } from "react-i18next"

import {
  type FloatingNavItem,
  FloatingSidebar,
  type FloatingSidebarBrandStatus,
} from "@/app/layout/floating-sidebar"
import { useGateway } from "@/hooks/use-gateway"

function isActivePath(pathname: string, url: string): boolean {
  return pathname === url || (url !== "/" && pathname.startsWith(`${url}/`))
}

export function AppSidebar({
  mobileNavigationOpen,
  onMobileNavigationOpenChange,
  desktopSidebarOpen,
  onDesktopSidebarOpenChange,
}: {
  mobileNavigationOpen: boolean
  onMobileNavigationOpenChange: (open: boolean) => void
  desktopSidebarOpen: boolean
  onDesktopSidebarOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation()
  const { state: gwState } = useGateway()
  const { pathname, searchStr } = useRouterState({
    select: (state) => ({
      pathname: state.location.pathname,
      searchStr: state.location.searchStr ?? "",
    }),
  })

  const searchParams = React.useMemo(
    () => new URLSearchParams(searchStr),
    [searchStr],
  )
  const pluginSection = searchParams.get("section") ?? "catalog"
  const configView = searchParams.get("view")

  const brandTone: FloatingSidebarBrandStatus["tone"] =
    gwState === "error"
      ? "error"
      : gwState === "starting" || gwState === "restarting"
        ? "starting"
        : gwState === "stopped"
          ? "stopped"
          : "live"

  const brandLabel =
    gwState === "running"
      ? t("chat.topbar.gatewayOnline", { defaultValue: "Gateway connected" })
      : gwState === "starting"
        ? t("chat.topbar.gatewayStarting", { defaultValue: "Gateway starting" })
        : gwState === "restarting"
          ? t("chat.topbar.gatewayRestarting", {
              defaultValue: "Gateway restarting",
            })
          : gwState === "error"
            ? t("chat.topbar.gatewayError", { defaultValue: "Gateway error" })
            : t("navigation.control", { defaultValue: "Agent Control" })

  const items: FloatingNavItem[] = React.useMemo(
    () => [
      {
        id: "chat",
        label: t("navigation.chat"),
        url: "/",
        icon: IconMessageCircle,
        isActive: isActivePath(pathname, "/"),
      },
      {
        id: "goals",
        label: t("navigation.goals", { defaultValue: "Goals" }),
        url: "/goals",
        icon: IconTarget,
        isActive: isActivePath(pathname, "/goals"),
      },
      {
        id: "drive",
        label: t("navigation.drive"),
        url: "/drive",
        icon: IconFolder,
        isActive: isActivePath(pathname, "/drive"),
      },
      {
        id: "memory",
        label: t("navigation.memory"),
        url: "/memory",
        icon: IconBrain,
        isActive: isActivePath(pathname, "/memory"),
      },
      {
        id: "agent",
        label: t("navigation.agent_group", { defaultValue: "Agent" }),
        icon: IconSparkles,
        isActive: pathname.startsWith("/agent"),
        subMenu: {
          sectionLabel: t("navigation.agent_group", { defaultValue: "Agent" }),
          items: [
            {
              id: "monitor",
              label: t("navigation.monitor"),
              url: "/agent/monitor",
              icon: IconEye,
              isActive: isActivePath(pathname, "/agent/monitor"),
            },
            {
              id: "activity",
              label: t("navigation.activity"),
              url: "/agent/activity",
              icon: IconActivity,
              isActive: isActivePath(pathname, "/agent/activity"),
            },
            {
              id: "skills",
              label: t("navigation.skills"),
              url: "/agent/skills",
              icon: IconSparkles,
              isActive: isActivePath(pathname, "/agent/skills"),
            },
            {
              id: "tools",
              label: t("navigation.tools"),
              url: "/agent/tools",
              icon: IconTool,
              isActive: isActivePath(pathname, "/agent/tools"),
            },
          ],
        },
      },
      {
        id: "models",
        label: t("navigation.models"),
        url: "/models",
        icon: IconChartDots3,
        isActive: isActivePath(pathname, "/models"),
      },
      {
        id: "channels",
        label: t("navigation.channels"),
        url: "/channels",
        icon: IconBroadcast,
        isActive: isActivePath(pathname, "/channels"),
      },
      {
        id: "plugins",
        label: t("navigation.plugins"),
        icon: IconPuzzle,
        isActive: isActivePath(pathname, "/plugins"),
        subMenu: {
          sectionLabel: t("navigation.plugins", { defaultValue: "Plugins" }),
          items: [
            {
              id: "plugins-catalog",
              label: t("pages.plugins.tabs.catalog", {
                defaultValue: "Catalog",
              }),
              url: "/plugins",
              search: { section: "catalog" },
              icon: IconPuzzle,
              isActive: pathname === "/plugins" && pluginSection === "catalog",
            },
            {
              id: "plugins-installed",
              label: t("pages.plugins.installed", {
                defaultValue: "Installed",
              }),
              url: "/plugins",
              search: { section: "installed" },
              icon: IconPuzzle,
              isActive: pathname === "/plugins" && pluginSection === "installed",
            },
            {
              id: "plugins-core",
              label: t("pages.plugins.tabs.core", { defaultValue: "Core" }),
              url: "/plugins",
              search: { section: "core" },
              icon: IconTool,
              isActive: pathname === "/plugins" && pluginSection === "core",
            },
            {
              id: "plugins-health",
              label: t("pages.plugins.tabs.health", {
                defaultValue: "Diagnostics",
              }),
              url: "/plugins",
              search: { section: "health" },
              icon: IconHeartRateMonitor,
              isActive: pathname === "/plugins" && pluginSection === "health",
            },
          ],
        },
      },
      {
        id: "settings",
        label: t("navigation.settings", { defaultValue: "Settings" }),
        icon: IconSettings,
        isActive:
          isActivePath(pathname, "/config") ||
          isActivePath(pathname, "/health"),
        subMenu: {
          sectionLabel: t("navigation.settings", { defaultValue: "Settings" }),
          items: [
            {
              id: "config",
              label: t("navigation.config"),
              url: "/config",
              icon: IconSettings,
              isActive: pathname === "/config" && configView !== "raw",
            },
            {
              id: "config-raw",
              label: t("pages.config.raw_json_title", {
                defaultValue: "Raw Config",
              }),
              url: "/config",
              search: { view: "raw" },
              icon: IconCode,
              isActive: pathname === "/config" && configView === "raw",
            },
            {
              id: "health",
              label: t("navigation.health"),
              url: "/health",
              icon: IconActivity,
              isActive: isActivePath(pathname, "/health"),
            },
          ],
        },
      },
    ],
    [configView, pathname, pluginSection, t],
  )

  return (
    <FloatingSidebar
      items={items}
      brandStatus={{
        label: `Agent Miki · ${brandLabel}`,
        productName: "Agent Miki",
        statusLabel: brandLabel,
        href: "/",
        tone: brandTone,
      }}
      mobileNavigationOpen={mobileNavigationOpen}
      onMobileNavigationOpenChange={onMobileNavigationOpenChange}
      desktopSidebarOpen={desktopSidebarOpen}
      onDesktopSidebarOpenChange={onDesktopSidebarOpenChange}
      ariaLabel={t("navigation.control", {
        defaultValue: "Primary navigation",
      })}
    />
  )
}
