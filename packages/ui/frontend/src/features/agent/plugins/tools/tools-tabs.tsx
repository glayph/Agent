import type { KeyboardEvent } from "react"
import { useTranslation } from "react-i18next"

import { cn } from "@/lib/utils"

import type { ToolsPageTab } from "./types"

interface ToolsTabsProps {
  activeTab: ToolsPageTab
  onChange: (tab: ToolsPageTab) => void
}

const tabs: Array<{
  defaultLabel: string
  key: ToolsPageTab
  translationKey: string
}> = [
  {
    key: "library",
    translationKey: "pages.agent.tools.library_title",
    defaultLabel: "Tool Library",
  },
  {
    key: "web-search",
    translationKey: "pages.agent.tools.web_search.title",
    defaultLabel: "Web Search",
  },
]

export function ToolsTabs({ activeTab, onChange }: ToolsTabsProps) {
  const { t } = useTranslation()

  const focusTab = (tab: ToolsPageTab) => {
    document.getElementById(`tools-tab-${tab}`)?.focus()
    onChange(tab)
  }

  const handleKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) => {
    switch (event.key) {
      case "ArrowRight":
      case "ArrowDown":
        event.preventDefault()
        focusTab(tabs[(index + 1) % tabs.length].key)
        break
      case "ArrowLeft":
      case "ArrowUp":
        event.preventDefault()
        focusTab(tabs[(index - 1 + tabs.length) % tabs.length].key)
        break
      case "Home":
        event.preventDefault()
        focusTab(tabs[0].key)
        break
      case "End":
        event.preventDefault()
        focusTab(tabs[tabs.length - 1].key)
        break
    }
  }

  return (
    <div className="px-4 pt-2 pb-1 sm:px-6">
      <div className="mx-auto w-full max-w-6xl">
        <div
          className="inline-flex flex-wrap items-center gap-1 rounded-full border border-[var(--topbar-border)] bg-[var(--topbar-control-bg)] p-1"
          role="tablist"
          aria-label={t("pages.agent.tools.tabs", "Tool sections")}
        >
          {tabs.map((tab, index) => (
            <button
              key={tab.key}
              id={`tools-tab-${tab.key}`}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.key}
              aria-controls={`tools-tab-panel-${tab.key}`}
              tabIndex={activeTab === tab.key ? 0 : -1}
              onClick={() => onChange(tab.key)}
              onKeyDown={(event) => handleKeyDown(event, index)}
              className={cn(
                "focus-visible:ring-ring/40 inline-flex h-8 cursor-pointer items-center rounded-full px-3.5 text-xs font-medium transition-all duration-200 ease-out outline-none focus-visible:ring-2 active:scale-95",
                activeTab === tab.key
                  ? "bg-[var(--topbar-active-bg)] text-[var(--topbar-active-text)] shadow-xs"
                  : "text-[var(--topbar-icon)] hover:text-[var(--topbar-icon-hover-text)]",
              )}
            >
              {t(tab.translationKey, tab.defaultLabel)}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
