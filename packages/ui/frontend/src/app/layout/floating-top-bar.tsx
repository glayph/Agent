import {
  IconAlertTriangle,
  IconClock,
  IconLoader2,
  IconLogout,
  IconMoon,
  IconPlayerPlay,
  IconPower,
  IconRefresh,
  IconSearch,
  IconSun,
  IconUser,
} from "@tabler/icons-react"
import { Link } from "@tanstack/react-router"
import { useAtomValue } from "jotai"
import * as React from "react"
import { useTranslation } from "react-i18next"

import { postLauncherDashboardLogout } from "@/api/launcher-auth"
import type { WorkspaceStatusTone } from "@/features/chat/components/workspace/types"
import { workspaceTopBarStatusAtom } from "@/features/chat/components/workspace/workspace-status-store"
import { useGateway } from "@/hooks/use-gateway"
import { useTheme } from "@/hooks/use-theme-hook"
import { notify } from "@/lib/notify"
import {
  formatSessionRemaining,
  useSessionRemainingMs,
} from "@/lib/session-expiry"
import { cn } from "@/lib/utils"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/shared/ui/alert-dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu"

export interface FloatingTopBarSegmentedOption {
  id: string
  label: string
  icon?: React.ComponentType<{ className?: string }>
  ariaLabel?: string
}

export interface FloatingTopBarProps {
  contextLabel?: string
  contextHref?: string
  activeLabel: string
  segmentedOptions?: FloatingTopBarSegmentedOption[]
  activeSegmentId?: string
  onSegmentChange?: (id: string) => void
  secondaryAction?: {
    label: string
    shortcut?: string
    onClick: () => void
    ariaLabel?: string
  }
  user?: {
    name: string
    avatarUrl?: string
  }
  className?: string
}

const MICRO_INTERACTION_CLASS =
  "transition-all duration-200 ease-out hover:scale-105 hover:-translate-y-0.5 active:scale-95 active:translate-y-0 hover:shadow-md hover:shadow-zinc-900/10 active:shadow-xs"

const FOCUS_RING_CLASS =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:ring-offset-2 dark:focus-visible:ring-zinc-100 dark:focus-visible:ring-offset-zinc-950"

const STATUS_DOT_CLASS: Record<WorkspaceStatusTone, string> = {
  neutral: "bg-zinc-400",
  success: "bg-emerald-500",
  warning: "bg-amber-500",
  info: "bg-sky-500",
}

export function FloatingTopBar({
  contextLabel = "Gateway",
  contextHref = "/",
  activeLabel,
  segmentedOptions,
  activeSegmentId,
  onSegmentChange,
  secondaryAction,
  user = { name: "Miki" },
  className,
}: FloatingTopBarProps) {
  const { t } = useTranslation()
  const { theme, setTheme } = useTheme()
  const workspaceStatus = useAtomValue(workspaceTopBarStatusAtom)
  const sessionRemainingMs = useSessionRemainingMs()
  const sessionLabel =
    sessionRemainingMs !== null && sessionRemainingMs > 0
      ? `Session expires in ${formatSessionRemaining(sessionRemainingMs)}`
      : null

  const {
    state: gwState,
    loading: gwLoading,
    canStart,
    startReason,
    restartRequired,
    pendingRestartFields,
    start,
    restart,
    stop,
    error: gwError,
  } = useGateway()

  const [showStopDialog, setShowStopDialog] = React.useState(false)
  const [showLogoutDialog, setShowLogoutDialog] = React.useState(false)

  const isRunning = gwState === "running"
  const isStarting = gwState === "starting"
  const isRestarting = gwState === "restarting"
  const isStopping = gwState === "stopping"
  const processRestartFields = pendingRestartFields.filter(
    (field) => field === "gateway.port" || field === "gateway.host",
  )
  const requiresProcessRestart =
    restartRequired && processRestartFields.length > 0
  const restartHint = requiresProcessRestart
    ? t("header.gateway.processRestartRequired", {
        fields: processRestartFields.join(", "),
      })
    : null
  const gatewayBusy = gwLoading || isStarting || isRestarting || isStopping
  const gatewayNotice =
    gwError ?? restartHint ?? (!canStart && startReason ? startReason : null)
  const gatewaySummary = restartRequired
    ? t("header.gateway.action.restartApp")
    : isStopping
      ? t("header.gateway.status.stopping")
      : isRestarting
        ? t("header.gateway.status.restarting")
        : isStarting
          ? t("header.gateway.status.starting")
          : isRunning
            ? t("header.gateway.status.running")
            : t("header.gateway.action.start")
  const gatewayActionLabel = isRunning
    ? t("header.gateway.action.stop")
    : isStopping
      ? t("header.gateway.status.stopping")
      : isRestarting
        ? t("header.gateway.status.restarting")
        : isStarting
          ? t("header.gateway.status.starting")
          : t("header.gateway.action.start")

  const handleLogout = async () => {
    try {
      const loggedOut = await postLauncherDashboardLogout()
      if (!loggedOut) {
        notify.error(
          t("header.logout.failed", {
            defaultValue: "Could not sign out. Please try again.",
          }),
          { id: "global-header:error:logout-failed" },
        )
        return
      }
      globalThis.location.assign("/launcher-login")
    } catch (error) {
      notify.error(
        error instanceof Error
          ? error.message
          : t("header.logout.failed", {
              defaultValue: "Could not sign out. Please try again.",
            }),
        { id: "global-header:error:logout-exception" },
      )
    }
  }

  const handleGatewayToggle = () => {
    if (gwLoading || isRestarting || isStopping || (!isRunning && !canStart)) {
      return
    }
    if (isRunning) return
    void start()
  }

  const handleGatewayRestart = () => {
    if (
      gwLoading ||
      isRestarting ||
      !isRunning ||
      !restartRequired ||
      !canStart ||
      requiresProcessRestart
    ) {
      return
    }
    void restart()
  }

  const confirmStop = () => {
    setShowStopDialog(false)
    stop()
  }

  const commandShortcut = React.useMemo(() => {
    if (typeof navigator === "undefined") return "⌘K"
    return /Mac|iPhone|iPad|iPod/i.test(navigator.platform) ? "⌘K" : "Ctrl K"
  }, [])

  const openCommandPalette = React.useCallback(() => {
    window.dispatchEvent(new Event("Miki:command"))
  }, [])

  const resolvedSegments: FloatingTopBarSegmentedOption[] = segmentedOptions ?? [
    {
      id: "light",
      label: t("header.appearance.light", { defaultValue: "Light" }),
      icon: IconSun,
      ariaLabel: t("header.appearance.light", { defaultValue: "Light theme" }),
    },
    {
      id: "dark",
      label: t("header.appearance.dark", { defaultValue: "Dark" }),
      icon: IconMoon,
      ariaLabel: t("header.appearance.dark", { defaultValue: "Dark theme" }),
    },
  ]

  const currentSegmentId = activeSegmentId ?? theme
  const handleSegmentSelect = (id: string) => {
    if (onSegmentChange) {
      onSegmentChange(id)
      return
    }
    if (id === "light" || id === "dark") {
      setTheme(id)
    }
  }

  const resolvedSecondary = secondaryAction ?? {
    label: t("command.search", { defaultValue: "Search" }),
    shortcut: commandShortcut,
    onClick: openCommandPalette,
    ariaLabel: `${t("command.search", { defaultValue: "Search" })} (${commandShortcut})`,
  }

  return (
    <>
      <AlertDialog open={showStopDialog} onOpenChange={setShowStopDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("header.gateway.stopDialog.title")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("header.gateway.stopDialog.description")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={confirmStop}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {t("header.gateway.stopDialog.confirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={showLogoutDialog} onOpenChange={setShowLogoutDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("header.logout.tooltip")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("header.logout.description")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction onClick={() => void handleLogout()}>
              {t("header.logout.confirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <header
        data-floating-topbar="true"
        className={cn(
          "fixed top-3 inset-x-0 z-30 px-3 sm:px-6 flex items-center justify-between gap-2 pointer-events-none select-none",
          className,
        )}
      >
        <div className="pointer-events-auto pl-14 sm:pl-16 min-w-0 flex items-center gap-2">
          <nav
            aria-label="Breadcrumb"
            className={cn(
              "inline-flex items-center gap-1.5 px-3 py-1 bg-white/95 backdrop-blur-md border border-zinc-200/90 rounded-full shadow-xs text-xs font-mono text-zinc-500 max-w-full dark:bg-zinc-900/95 dark:border-zinc-800/90 dark:text-zinc-400",
              MICRO_INTERACTION_CLASS,
            )}
          >
            <Link
              to={contextHref}
              className={cn(
                "hidden sm:inline-flex items-center whitespace-nowrap shrink-0 rounded-full text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 transition-colors",
                FOCUS_RING_CLASS,
              )}
            >
              {contextLabel}
            </Link>
            <span
              className="hidden sm:inline text-zinc-300 dark:text-zinc-600 shrink-0"
              aria-hidden="true"
            >
              /
            </span>
            <span className="font-medium text-zinc-900 dark:text-zinc-100 truncate max-w-[120px] sm:max-w-[220px]">
              {activeLabel}
            </span>
          </nav>

          {workspaceStatus && workspaceStatus.statuses.length > 0 && (
            <div
              role="group"
              aria-label={workspaceStatus.statuses.map((s) => s.label).join(", ")}
              aria-live="polite"
              className="hidden md:inline-flex items-center gap-1 p-1 bg-white/95 backdrop-blur-md border border-zinc-200/90 rounded-full shadow-xs text-[11px] dark:bg-zinc-900/95 dark:border-zinc-800/90"
            >
              {workspaceStatus.statuses.map((status) => {
                const dot = (
                  <span
                    aria-hidden="true"
                    className={cn(
                      "floating-status-dot size-1.5 shrink-0 rounded-full",
                      STATUS_DOT_CLASS[status.tone ?? "neutral"],
                    )}
                  />
                )
                return status.onClick ? (
                  <button
                    key={status.label}
                    type="button"
                    onClick={status.onClick}
                    aria-label={status.label}
                    title={status.label}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-zinc-600 hover:text-zinc-900 hover:bg-zinc-100/80 dark:text-zinc-300 dark:hover:text-white dark:hover:bg-zinc-800/80 whitespace-nowrap transition-colors",
                      FOCUS_RING_CLASS,
                    )}
                  >
                    {dot}
                    <span className="hidden xl:inline max-w-36 truncate">{status.label}</span>
                  </button>
                ) : (
                  <span
                    key={status.label}
                    aria-label={status.label}
                    title={status.label}
                    className="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-zinc-600 dark:text-zinc-300 whitespace-nowrap"
                  >
                    {dot}
                    <span className="hidden xl:inline max-w-36 truncate">{status.label}</span>
                  </span>
                )
              })}

              {workspaceStatus.isWorking && (
                <button
                  type="button"
                  data-testid="working-indicator"
                  onClick={workspaceStatus.onWorkingClick}
                  aria-label={workspaceStatus.workingLabel}
                  title={workspaceStatus.workingLabel}
                  className={cn(
                    "inline-flex size-5 items-center justify-center rounded-full text-zinc-900 hover:bg-zinc-100 dark:text-zinc-100 dark:hover:bg-zinc-800 transition-colors",
                    FOCUS_RING_CLASS,
                  )}
                >
                  <IconLoader2
                    aria-hidden="true"
                    className="size-3 motion-safe:animate-spin motion-reduce:animate-none"
                  />
                </button>
              )}
            </div>
          )}
        </div>

        <div className="pointer-events-auto inline-flex items-center gap-1.5 p-1 bg-white/95 backdrop-blur-md border border-zinc-200/90 rounded-full shadow-xs text-xs shrink-0 dark:bg-zinc-900/95 dark:border-zinc-800/90">
          <div
            role="group"
            aria-label={t("header.appearance.label", { defaultValue: "Appearance" })}
            className="inline-flex items-center p-0.5 bg-zinc-100 rounded-full dark:bg-zinc-800/90"
          >
            {resolvedSegments.map((option) => {
              const OptionIcon = option.icon
              const isActive = currentSegmentId === option.id
              return (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={isActive}
                  aria-label={option.ariaLabel ?? option.label}
                  title={option.label}
                  onClick={() => handleSegmentSelect(option.id)}
                  className={cn(
                    "inline-flex items-center gap-1 px-2 sm:px-2.5 py-1 rounded-full text-xs font-medium whitespace-nowrap shrink-0 transition-all duration-200 ease-out active:scale-95",
                    FOCUS_RING_CLASS,
                    isActive
                      ? "bg-zinc-900 text-white shadow-xs dark:bg-zinc-100 dark:text-zinc-900"
                      : "text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100",
                  )}
                >
                  {OptionIcon && (
                    <OptionIcon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  )}
                  <span className="hidden sm:inline">{option.label}</span>
                </button>
              )
            })}
          </div>

          <button
            type="button"
            onClick={resolvedSecondary.onClick}
            aria-label={resolvedSecondary.ariaLabel ?? resolvedSecondary.label}
            title={resolvedSecondary.ariaLabel ?? resolvedSecondary.label}
            className={cn(
              "inline-flex items-center gap-1.5 px-2 sm:px-2.5 py-1 text-xs font-medium text-zinc-600 hover:text-zinc-900 border border-zinc-200 bg-white hover:bg-zinc-50 rounded-full whitespace-nowrap shrink-0 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:text-white dark:hover:bg-zinc-800",
              MICRO_INTERACTION_CLASS,
              FOCUS_RING_CLASS,
            )}
          >
            <IconSearch className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span className="hidden sm:inline">{resolvedSecondary.label}</span>
            {resolvedSecondary.shortcut && (
              <kbd className="hidden md:inline font-mono text-[10px] text-zinc-400 dark:text-zinc-500">
                {resolvedSecondary.shortcut}
              </kbd>
            )}
          </button>

          <div className="inline-flex items-center gap-1 pl-0.5 pr-0.5">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  aria-label={t("header.menu.open", { defaultValue: "Account and gateway menu" })}
                  title={t("header.menu.open", { defaultValue: "Account and gateway menu" })}
                  className={cn(
                    "inline-flex items-center gap-1.5 pl-0.5 pr-1.5 sm:pr-2 py-0.5 rounded-full text-xs font-medium text-zinc-700 hover:text-zinc-900 hover:bg-zinc-100/80 dark:text-zinc-200 dark:hover:text-white dark:hover:bg-zinc-800/80",
                    MICRO_INTERACTION_CLASS,
                    FOCUS_RING_CLASS,
                  )}
                >
                  {user.avatarUrl ? (
                    <img
                      src={user.avatarUrl}
                      alt={user.name}
                      referrerPolicy="no-referrer"
                      className="w-6 h-6 rounded-full object-cover border border-zinc-200 dark:border-zinc-700 shrink-0"
                    />
                  ) : (
                    <span className="w-6 h-6 rounded-full bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900 flex items-center justify-center shrink-0">
                      <IconUser className="w-3.5 h-3.5" aria-hidden="true" />
                    </span>
                  )}
                  <span className="hidden md:inline max-w-[76px] truncate text-zinc-800 dark:text-zinc-200">
                    {user.name}
                  </span>
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="end"
                sideOffset={10}
                className="w-56 rounded-xl border border-zinc-200/90 bg-white/95 backdrop-blur-md p-1.5 shadow-xl dark:border-zinc-800/90 dark:bg-zinc-900/95"
              >
                <div className="px-2 py-1 text-[10px] font-mono uppercase tracking-wider text-zinc-400">
                  {t("chat.workspace.gateway", { defaultValue: "Gateway" })}
                </div>
                <div className="text-zinc-600 dark:text-zinc-300 flex h-7 items-center gap-2 px-2 text-xs">
                  {gatewayBusy ? (
                    <IconLoader2 className="size-3.5 animate-spin shrink-0" />
                  ) : restartRequired ? (
                    <IconAlertTriangle className="text-amber-500 size-3.5 shrink-0" />
                  ) : isRunning ? (
                    <IconPower className="text-emerald-500 size-3.5 shrink-0" />
                  ) : (
                    <IconPlayerPlay className="size-3.5 shrink-0" />
                  )}
                  <span className="min-w-0 flex-1 truncate">{gatewaySummary}</span>
                </div>

                {restartRequired && !requiresProcessRestart && (
                  <DropdownMenuItem
                    onSelect={handleGatewayRestart}
                    className="h-8 rounded-lg px-2 py-1.5 text-xs"
                    disabled={
                      gwLoading ||
                      isRestarting ||
                      isStopping ||
                      !isRunning ||
                      !canStart ||
                      requiresProcessRestart
                    }
                  >
                    <IconRefresh className="size-3.5" />
                    <span className="truncate">
                      {t("header.gateway.action.restart")}
                    </span>
                  </DropdownMenuItem>
                )}

                {isRunning ? (
                  <DropdownMenuItem
                    variant="destructive"
                    onSelect={() => setShowStopDialog(true)}
                    className="h-8 rounded-lg px-2 py-1.5 text-xs"
                    disabled={gwLoading || isRestarting || isStopping}
                  >
                    <IconPower className="size-3.5" />
                    <span className="truncate">
                      {t("header.gateway.action.stop")}
                    </span>
                  </DropdownMenuItem>
                ) : (
                  <DropdownMenuItem
                    onSelect={handleGatewayToggle}
                    className="h-8 rounded-lg px-2 py-1.5 text-xs"
                    disabled={
                      gwLoading ||
                      isStarting ||
                      isRestarting ||
                      isStopping ||
                      !canStart
                    }
                  >
                    {gatewayBusy ? (
                      <IconLoader2 className="size-3.5 animate-spin" />
                    ) : (
                      <IconPlayerPlay className="size-3.5" />
                    )}
                    <span className="truncate">{gatewayActionLabel}</span>
                  </DropdownMenuItem>
                )}

                {gatewayNotice && (
                  <div className="text-amber-600 dark:text-amber-400 truncate px-2 py-1 text-[11px] leading-none">
                    {gatewayNotice}
                  </div>
                )}

                {sessionLabel && (
                  <>
                    <div className="my-1 h-px bg-zinc-200/80 dark:bg-zinc-800" />
                    <div className="text-zinc-500 flex h-7 items-center gap-2 px-2 text-xs">
                      <IconClock className="size-3.5 shrink-0" />
                      <span className="min-w-0 flex-1 truncate">
                        {sessionLabel}
                      </span>
                    </div>
                  </>
                )}

                <div className="my-1 h-px bg-zinc-200/80 dark:bg-zinc-800" />
                <DropdownMenuItem
                  variant="destructive"
                  onSelect={() => setShowLogoutDialog(true)}
                  className="h-8 rounded-lg px-2 py-1.5 text-xs"
                >
                  <IconLogout className="size-3.5" />
                  <span className="truncate">{t("header.logout.confirm")}</span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>

            <button
              type="button"
              onClick={() => setShowLogoutDialog(true)}
              aria-label={t("header.logout.confirm", { defaultValue: "Sign out" })}
              title={t("header.logout.confirm", { defaultValue: "Sign out" })}
              className={cn(
                "inline-flex items-center justify-center w-6 h-6 rounded-full text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:text-zinc-100 dark:hover:bg-zinc-800",
                MICRO_INTERACTION_CLASS,
                FOCUS_RING_CLASS,
              )}
            >
              <IconLogout className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            </button>
          </div>
        </div>
      </header>
    </>
  )
}
