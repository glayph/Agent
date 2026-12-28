import { IconMenu2, IconX } from "@tabler/icons-react"
import * as React from "react"
import { useTranslation } from "react-i18next"

import { useGateway } from "@/hooks/use-gateway"
import { cn } from "@/lib/utils"

interface MobileNavigationContextValue {
  open: boolean
  setOpen: (open: boolean) => void
}

const MobileNavigationContext =
  React.createContext<MobileNavigationContextValue | null>(null)

export function MobileNavigationProvider({
  open,
  onOpenChange,
  children,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  children: React.ReactNode
}) {
  const value = React.useMemo(
    () => ({ open, setOpen: onOpenChange }),
    [open, onOpenChange],
  )
  return (
    <MobileNavigationContext.Provider value={value}>
      {children}
    </MobileNavigationContext.Provider>
  )
}

export function MobileNavTrigger({ className }: { className?: string }) {
  const ctx = React.useContext(MobileNavigationContext)
  const { t } = useTranslation()
  const { state: gwState } = useGateway()

  if (!ctx) return null

  const { open, setOpen } = ctx
  const isRunning = gwState === "running"
  const isStarting = gwState === "starting" || gwState === "restarting"

  const label = t(open ? "navigation.close" : "navigation.open", {
    defaultValue: open ? "Close navigation" : "Open navigation",
  })

  return (
    <button
      type="button"
      onClick={() => setOpen(!open)}
      aria-label={label}
      title={label}
      aria-expanded={open}
      className={cn(
        "relative inline-flex size-9 md:size-8 shrink-0 items-center justify-center rounded-full border border-[var(--topbar-border)] bg-[var(--topbar-input-bg)] text-[var(--topbar-icon)] transition-colors hover:bg-[var(--topbar-icon-hover-bg)] hover:text-[var(--topbar-icon-hover-text)] focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none md:hidden",
        className,
      )}
    >
      {open ? (
        <IconX className="size-4" aria-hidden="true" />
      ) : (
        <IconMenu2 className="size-4" aria-hidden="true" />
      )}
      <span
        aria-hidden="true"
        className={cn(
          "ring-card absolute right-0.5 bottom-0.5 size-2 rounded-full ring-2",
          isRunning
            ? "bg-emerald-500"
            : isStarting
              ? "bg-amber-500"
              : gwState === "error"
                ? "bg-rose-500"
                : "bg-muted-foreground",
        )}
      />
    </button>
  )
}
