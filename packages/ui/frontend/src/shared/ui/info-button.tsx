import { IconInfoCircle } from "@tabler/icons-react"
import * as React from "react"

import { cn } from "@/lib/utils"

export interface InfoButtonProps {
  content: React.ReactNode
  label?: string
  align?: "start" | "end"
  className?: string
}

/**
 * Compact clickable (i) info button that reveals descriptions on demand
 * instead of cluttering Tools, Activity, or Agent pages with permanent prose.
 */
export function InfoButton({
  content,
  label = "More information",
  align = "start",
  className,
}: InfoButtonProps) {
  const [open, setOpen] = React.useState(false)
  const containerRef = React.useRef<HTMLDivElement>(null)
  const buttonRef = React.useRef<HTMLButtonElement>(null)
  const dialogId = React.useId()

  React.useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false)
        buttonRef.current?.focus()
      }
    }
    document.addEventListener("pointerdown", onPointerDown)
    window.addEventListener("keydown", onKeyDown)
    return () => {
      document.removeEventListener("pointerdown", onPointerDown)
      window.removeEventListener("keydown", onKeyDown)
    }
  }, [open])

  return (
    <div ref={containerRef} className={cn("relative inline-flex shrink-0", className)}>
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-label={label}
        aria-expanded={open}
        aria-controls={open ? dialogId : undefined}
        title={label}
        className="inline-flex size-8 sm:size-6 items-center justify-center rounded-full text-muted-foreground transition-colors duration-150 hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
      >
        <IconInfoCircle className="size-3.5" aria-hidden="true" />
      </button>
      {open ? (
        <div
          id={dialogId}
          role="dialog"
          aria-label={label}
          className={cn(
            "absolute top-full z-50 mt-2 w-64 max-w-[calc(100vw-2rem)] rounded-xl border border-border/80 bg-popover/95 p-3 text-xs leading-relaxed text-popover-foreground shadow-lg backdrop-blur-md transition-[opacity,transform] duration-150 ease-out motion-reduce:transition-none",
            align === "end" ? "right-0" : "left-0",
          )}
        >
          {content}
        </div>
      ) : null}
    </div>
  )
}
