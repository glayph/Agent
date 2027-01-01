import {
  IconAlertTriangle,
  IconClock,
  IconDownload,
  IconLoader2,
  IconLogout,
  IconMenu2,
  IconMoon,
  IconPlayerPlay,
  IconPower,
  IconRefresh,
  IconSearch,
  IconSun,
  IconUser,
  IconX,
} from "@tabler/icons-react"
import * as React from "react"
import { useTranslation } from "react-i18next"

import { postLauncherDashboardLogout } from "@/api/launcher-auth"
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
  mobileNavigationOpen?: boolean
  onMobileNavigationOpenChange?: (open: boolean) => void
  className?: string
}

const MICRO_INTERACTION_CLASS =
  "transition-[background-color,color,transform] duration-150 ease-out active:scale-95 motion-reduce:transition-none"

const FOCUS_RING_CLASS =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"

interface MikiBeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>
}

export function FloatingTopBar({
  segmentedOptions,
  activeSegmentId,
  onSegmentChange,
  secondaryAction,
  user = { name: "Miki" },
  mobileNavigationOpen = false,
  onMobileNavigationOpenChange,
  className,
}: FloatingTopBarProps) {
  const { t } = useTranslation()
  const { theme, setTheme } = useTheme()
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
  const [installPrompt, setInstallPrompt] = React.useState<MikiBeforeInstallPromptEvent | null>(null)

  React.useEffect(() => {
    const onBeforeInstallPrompt = (event: Event) => {
      event.preventDefault()
      setInstallPrompt(event as MikiBeforeInstallPromptEvent)
    }
    window.addEventListener("beforeinstallprompt", onBeforeInstallPrompt)
    return () => window.removeEventListener("beforeinstallprompt", onBeforeInstallPrompt)
  }, [])

  const handleInstall = async () => {
    if (!installPrompt) {
      notify.info("To install Miki, use your browser menu and choose Install app or Add to home screen.", { id: "floating-top-bar:info-1" })
      return
    }
    await installPrompt.prompt()
    await installPrompt.userChoice
    setInstallPrompt(null)
  }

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
  const mobileNavigationLabel = `${t(
    mobileNavigationOpen ? "navigation.close" : "navigation.open",
    {
      defaultValue: mobileNavigationOpen
        ? "Close navigation"
        : "Open navigation",
    },
  )} · Agent Miki`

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

  const resolvedSegments: FloatingTopBarSegmentedOption[] =
    segmentedOptions ?? [
      {
        id: "light",
        label: t("header.appearance.light", { defaultValue: "Light" }),
        icon: IconSun,
        ariaLabel: t("header.appearance.light", {
          defaultValue: "Light theme",
        }),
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
          "sticky top-0 z-20 flex min-h-11 w-full shrink-0 items-center justify-between gap-2 border-b border-border/50 bg-background/80 px-2.5 py-1 backdrop-blur-md select-none sm:min-h-12 sm:px-4 sm:py-1.5",
          className,
        )}
      >
        <div className="flex min-w-0 items-center gap-2">
          <div className="mr-1 hidden min-w-0 items-center gap-2.5 md:flex">
            <div className="flex size-8 items-center justify-center rounded-lg bg-foreground text-background shadow-sm">
              <span className="text-sm font-semibold">M</span>
            </div>
            <div className="min-w-0 leading-tight">
              <div className="truncate text-sm font-semibold tracking-[-0.01em] text-foreground">Miki</div>
            </div>
            <span className="mx-1 h-5 w-px bg-border/70" aria-hidden="true" />
          </div>
          {onMobileNavigationOpenChange && (
            <button
              type="button"
              onClick={() =>
                onMobileNavigationOpenChange(!mobileNavigationOpen)
              }
              aria-label={mobileNavigationLabel}
              title={mobileNavigationLabel}
              aria-expanded={mobileNavigationOpen}
              className={cn(
                "relative inline-flex size-9 shrink-0 items-center justify-center rounded-full border border-[var(--topbar-border)] bg-transparent text-[var(--topbar-text)] transition-colors hover:bg-[var(--topbar-icon-hover-bg)] md:hidden",
                FOCUS_RING_CLASS,
              )}
            >
              {mobileNavigationOpen ? (
                <IconX className="size-4" aria-hidden="true" />
              ) : (
                <IconMenu2 className="size-4" aria-hidden="true" />
              )}
              <span
                aria-hidden="true"
                className={cn(
                  "ring-card absolute right-1 bottom-1 size-2 rounded-full ring-2",
                  isRunning
                    ? "bg-emerald-500"
                    : isStarting || isRestarting
                      ? "bg-amber-500"
                      : gwState === "error"
                        ? "bg-rose-500"
                        : "bg-muted-foreground",
                )}
              />
            </button>
          )}
        </div>

          <div className="inline-flex h-8 max-w-[calc(100vw-3.5rem)] shrink-0 items-center gap-0.5 rounded-lg border border-[var(--topbar-border)] bg-transparent p-0.5 text-xs text-[var(--topbar-text)] sm:h-9 sm:max-w-none sm:gap-1 sm:rounded-xl sm:p-1">
          <div
            role="group"
            aria-label={t("header.appearance.label", {
              defaultValue: "Appearance",
            })}
            className="floating-topbar__appearance inline-flex items-center rounded-lg bg-transparent p-0.5"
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
                      "inline-flex h-6 shrink-0 items-center gap-1 rounded-md px-1.5 text-xs font-medium whitespace-nowrap transition-[background-color,color,transform] duration-150 ease-out active:scale-95 motion-reduce:transition-none sm:h-7 sm:px-2.5",
                    FOCUS_RING_CLASS,
                    isActive
                      ? "bg-[var(--topbar-active-bg)] text-[var(--topbar-active-text)] shadow-xs"
                      : "text-[var(--topbar-icon)] hover:text-[var(--topbar-icon-hover-text)]",
                  )}
                >
                  {OptionIcon && (
                    <OptionIcon
                      className="h-3.5 w-3.5 shrink-0"
                      aria-hidden="true"
                    />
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
              "floating-topbar__search inline-flex h-6 shrink-0 items-center gap-1.5 rounded-md border border-[var(--topbar-input-border)] bg-transparent px-1.5 text-xs font-medium whitespace-nowrap text-[var(--topbar-icon)] hover:bg-[var(--topbar-icon-hover-bg)] hover:text-[var(--topbar-icon-hover-text)] sm:h-7 sm:px-2.5",
              MICRO_INTERACTION_CLASS,
              FOCUS_RING_CLASS,
            )}
          >
            <IconSearch className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="hidden sm:inline">{resolvedSecondary.label}</span>
            {resolvedSecondary.shortcut && (
              <kbd className="text-muted-foreground hidden font-mono text-[10px] md:inline">
                {resolvedSecondary.shortcut}
              </kbd>
            )}
          </button>

          <div className="inline-flex items-center gap-1 pr-0.5 pl-0.5">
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
                    "inline-flex h-6 items-center gap-1.5 rounded-full py-0.5 pr-1 pl-0.5 text-xs font-medium text-[var(--topbar-text)] hover:bg-[var(--topbar-icon-hover-bg)] sm:h-7 sm:pr-2",
                    MICRO_INTERACTION_CLASS,
                    FOCUS_RING_CLASS,
                  )}
                >
                  <span className="relative inline-flex shrink-0">
                    {user.avatarUrl ? (
                      <img
                        src={user.avatarUrl}
                        alt={user.name}
                        referrerPolicy="no-referrer"
                        className="h-6 w-6 shrink-0 rounded-full border border-[var(--topbar-border)] object-cover"
                      />
                    ) : (
                      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[var(--topbar-active-bg)] text-[var(--topbar-active-text)] sm:h-6 sm:w-6">
                        <IconUser className="h-3.5 w-3.5" aria-hidden="true" />
                      </span>
                    )}
                    <span
                      aria-hidden="true"
                      className={cn(
                        "ring-background absolute -right-0.5 -bottom-0.5 size-2 rounded-full ring-2",
                        isRunning
                          ? "bg-emerald-500"
                          : isStarting || isRestarting
                            ? "bg-amber-500"
                            : gwState === "error"
                              ? "bg-rose-500"
                              : "bg-muted-foreground/60",
                      )}
                    />
                  </span>
                  <span className="hidden max-w-[76px] truncate text-[var(--topbar-text)] md:inline">
                    {user.name}
                  </span>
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
                  <div className="truncate px-2 py-1 text-[11px] leading-none text-amber-600 dark:text-amber-400">
                    {gatewayNotice}
                  </div>
                )}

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
                  onSelect={() => void handleInstall()}
                  className="h-8 rounded-lg px-2 py-1.5 text-xs"
                >
                  <IconDownload className="size-3.5" />
                  <span className="truncate">Install Miki as a browser app</span>
                </DropdownMenuItem>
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


          </div>
        </div>
      </header>
    </>
  )
}
