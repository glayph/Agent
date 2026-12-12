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
  IconSettings,
  IconSun,
  IconUser,
} from "@tabler/icons-react"
import * as React from "react"
import { useTranslation } from "react-i18next"

import { postLauncherDashboardLogout } from "@/api/launcher-auth"
import type { ThemePreference } from "@/hooks/theme-context"
import { useGateway } from "@/hooks/use-gateway.ts"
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
} from "@/shared/ui/alert-dialog.tsx"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu.tsx"

type ThemeOption = {
  value: ThemePreference
  label: string
  Icon: React.ComponentType<{ className?: string }>
}

const MICRO_INTERACTION_CLASS =
  "transition-all duration-200 ease-out active:scale-95"

const FOCUS_RING_CLASS =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"

export function GlobalHeaderActions({
  user = { name: "Miki" },
}: {
  user?: { name: string; avatarUrl?: string }
}) {
  const { t } = useTranslation()
  const { theme, preference, setTheme } = useTheme()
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
  const showNotConnectedHint =
    !isRestarting &&
    !isStopping &&
    canStart &&
    (gwState === "stopped" || gwState === "error")

  const [showStopDialog, setShowStopDialog] = React.useState(false)
  const [showLogoutDialog, setShowLogoutDialog] = React.useState(false)

  const commandShortcut = React.useMemo(() => {
    if (typeof navigator === "undefined") return "⌘K"
    return /Mac|iPhone|iPad|iPod/i.test(navigator.platform) ? "⌘K" : "Ctrl K"
  }, [])

  const openCommandPalette = React.useCallback(() => {
    window.dispatchEvent(new Event("Miki:command"))
  }, [])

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

  const requestGatewayStop = () => {
    setShowStopDialog(true)
  }

  const handleGatewayToggle = () => {
    if (gwLoading || isRestarting || isStopping || (!isRunning && !canStart)) {
      return
    }
    if (isRunning) {
      return
    }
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
  const gatewayNotice =
    gwError ?? restartHint ?? (!canStart && startReason ? startReason : null)
  const gatewayBusy = gwLoading || isStarting || isRestarting || isStopping
  const gatewayActionLabel = isRunning
    ? t("header.gateway.action.stop")
    : isStopping
      ? t("header.gateway.status.stopping")
      : isRestarting
        ? t("header.gateway.status.restarting")
        : isStarting
          ? t("header.gateway.status.starting")
          : t("header.gateway.action.start")

  const themeOptions: ThemeOption[] = [
    {
      value: "light",
      label: t("header.appearance.light", { defaultValue: "Light" }),
      Icon: IconSun,
    },
    {
      value: "dark",
      label: t("header.appearance.dark", { defaultValue: "Dark" }),
      Icon: IconMoon,
    },
    {
      value: "system",
      label: t("header.appearance.system", { defaultValue: "System" }),
      Icon: IconSettings,
    },
  ]

  const currentThemeOption =
    themeOptions.find((opt) => opt.value === preference) ?? themeOptions[0]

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

      <div
        data-global-header-actions="true"
        className="inline-flex shrink-0 items-center gap-1.5 text-xs text-[var(--topbar-text)]"
      >
        <div
          role="group"
          aria-label={`${t("header.appearance.label")}: ${t(
            "header.appearance.current",
            { theme },
          )}`}
          className="hidden items-center rounded-full bg-[var(--topbar-control-bg)] p-0.5 sm:inline-flex"
        >
          {themeOptions.map(({ value, label, Icon }) => {
            const isActive = preference === value
            return (
              <button
                key={value}
                type="button"
                aria-pressed={isActive}
                aria-label={label}
                title={label}
                onClick={() => setTheme(value)}
                className={cn(
                  "inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-medium transition-all duration-200 ease-out active:scale-95",
                  FOCUS_RING_CLASS,
                  isActive
                    ? "bg-[var(--topbar-active-bg)] text-[var(--topbar-active-text)] shadow-xs"
                    : "text-[var(--topbar-icon)] hover:text-[var(--topbar-icon-hover-text)]",
                )}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              </button>
            )
          })}
        </div>

        <button
          type="button"
          onClick={openCommandPalette}
          aria-label={`${t("command.search", { defaultValue: "Search" })} (${commandShortcut})`}
          title={`${t("command.search", { defaultValue: "Search" })} (${commandShortcut})`}
          className={cn(
            "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border border-[var(--topbar-input-border)] bg-[var(--topbar-input-bg)] px-2 text-xs font-medium whitespace-nowrap text-[var(--topbar-icon)] hover:bg-[var(--topbar-icon-hover-bg)] hover:text-[var(--topbar-icon-hover-text)] sm:px-2.5",
            MICRO_INTERACTION_CLASS,
            FOCUS_RING_CLASS,
          )}
        >
          <IconSearch className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <kbd className="text-muted-foreground hidden font-mono text-[10px] xl:inline">
            {commandShortcut}
          </kbd>
        </button>

        <div className="inline-flex items-center gap-1">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label={t("header.menu.open", {
                  defaultValue: "Account and gateway menu",
                })}
                title={t("header.menu.open", {
                  defaultValue: "Account and gateway menu",
                })}
                className={cn(
                  "relative inline-flex h-7 items-center gap-1.5 rounded-full py-0.5 pr-1 pl-0.5 text-xs font-medium text-[var(--topbar-text)] hover:bg-[var(--topbar-icon-hover-bg)] lg:pr-2",
                  MICRO_INTERACTION_CLASS,
                  FOCUS_RING_CLASS,
                )}
              >
                {user.avatarUrl ? (
                  <img
                    src={user.avatarUrl}
                    alt={user.name}
                    referrerPolicy="no-referrer"
                    className="h-6 w-6 shrink-0 rounded-full border border-[var(--topbar-border)] object-cover"
                  />
                ) : (
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--topbar-active-bg)] text-[var(--topbar-active-text)]">
                    <IconUser className="h-3.5 w-3.5" aria-hidden="true" />
                  </span>
                )}
                <span className="hidden max-w-[72px] truncate text-[var(--topbar-text)] lg:inline">
                  {user.name}
                </span>
                {showNotConnectedHint && (
                  <span
                    className="bg-destructive ring-card absolute -top-0.5 -right-0.5 size-2 rounded-full ring-2"
                    title={t("chat.notConnected")}
                    aria-label={t("chat.notConnected")}
                  />
                )}
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              sideOffset={10}
              className="w-56 rounded-xl border border-[var(--topbar-border)] bg-[var(--topbar-bg)] p-1.5 text-[var(--topbar-text)] shadow-xl backdrop-blur-md"
            >
              <div className="text-muted-foreground px-2 py-1 font-mono text-[10px] tracking-wider uppercase">
                {t("chat.workspace.gateway", { defaultValue: "Gateway" })}
              </div>
              <div className="flex h-7 items-center gap-2 px-2 text-xs text-[var(--topbar-icon)]">
                {gatewayBusy ? (
                  <IconLoader2 className="size-3.5 shrink-0 animate-spin" />
                ) : restartRequired ? (
                  <IconAlertTriangle className="size-3.5 shrink-0 text-amber-500" />
                ) : isRunning ? (
                  <IconPower className="size-3.5 shrink-0 text-emerald-500" />
                ) : (
                  <IconPlayerPlay className="size-3.5 shrink-0" />
                )}
                <span className="min-w-0 flex-1 truncate">
                  {gatewaySummary}
                </span>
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
                  onSelect={requestGatewayStop}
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
                <div className="truncate px-2 py-1 text-[11px] leading-none text-amber-600 dark:text-amber-400">
                  {gatewayNotice}
                </div>
              )}

              <div className="sm:hidden">
                <div className="my-1 h-px bg-[var(--topbar-border)]" />
                <div className="text-muted-foreground flex items-center justify-between px-2 py-1 font-mono text-[10px] tracking-wider uppercase">
                  <span>{t("header.appearance.label")}</span>
                  <currentThemeOption.Icon className="size-3" />
                </div>
                <div className="grid grid-cols-3 gap-1 rounded-full bg-[var(--topbar-control-bg)] p-0.5">
                  {themeOptions.map(({ value, label, Icon }) => {
                    const active = preference === value
                    return (
                      <button
                        key={value}
                        type="button"
                        className={cn(
                          "flex h-7 items-center justify-center rounded-full transition-all duration-200",
                          active
                            ? "bg-[var(--topbar-active-bg)] text-[var(--topbar-active-text)] shadow-xs"
                            : "text-[var(--topbar-icon)] hover:text-[var(--topbar-icon-hover-text)]",
                        )}
                        aria-label={label}
                        aria-pressed={active}
                        title={label}
                        onClick={() => setTheme(value)}
                      >
                        <Icon className="size-3.5" />
                      </button>
                    )
                  })}
                </div>
              </div>

              {sessionLabel && (
                <>
                  <div className="my-1 h-px bg-[var(--topbar-border)]" />
                  <div className="text-muted-foreground flex h-7 items-center gap-2 px-2 text-xs">
                    <IconClock className="size-3.5 shrink-0" />
                    <span className="min-w-0 flex-1 truncate">
                      {sessionLabel}
                    </span>
                  </div>
                </>
              )}

              <div className="my-1 h-px bg-[var(--topbar-border)]" />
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
            aria-label={t("header.logout.confirm", {
              defaultValue: "Sign out",
            })}
            title={t("header.logout.confirm", { defaultValue: "Sign out" })}
            className={cn(
              "hidden h-7 w-7 items-center justify-center rounded-full text-[var(--topbar-icon)] hover:bg-[var(--topbar-icon-hover-bg)] hover:text-[var(--topbar-icon-hover-text)] sm:inline-flex",
              MICRO_INTERACTION_CLASS,
              FOCUS_RING_CLASS,
            )}
          >
            <IconLogout className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          </button>
        </div>
      </div>
    </>
  )
}
