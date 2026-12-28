import { IconLayoutGrid, IconLayoutList, IconSearch } from "@tabler/icons-react"
import { useTranslation } from "react-i18next"

import { cn } from "@/lib/utils"
import { Input } from "@/shared/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/shared/ui/select"

import { getOriginLabel } from "./origin-utils"
import type { SkillLayoutMode, SkillSortOption } from "./types"

interface FilterBarProps {
  searchQuery: string
  sourceFilter: string
  availableOrigins: string[]
  sortOrder: SkillSortOption
  layoutMode: SkillLayoutMode
  onSearchQueryChange: (value: string) => void
  onSourceFilterChange: (value: string) => void
  onSortOrderChange: (value: SkillSortOption) => void
  onLayoutModeChange: (value: SkillLayoutMode) => void
}

export function FilterBar({
  searchQuery,
  sourceFilter,
  availableOrigins,
  sortOrder,
  layoutMode,
  onSearchQueryChange,
  onSourceFilterChange,
  onSortOrderChange,
  onLayoutModeChange,
}: FilterBarProps) {
  const { t } = useTranslation()

  return (
    <div className="flex flex-wrap items-center gap-3 rounded-2xl sm:rounded-[1.75rem] border border-zinc-200/90 bg-white/95 px-3 py-1.5 shadow-xs backdrop-blur-md dark:border-zinc-800/90 dark:bg-zinc-900/95">
      <div className="relative min-w-[200px] flex-1">
        <IconSearch className="text-muted-foreground absolute top-1/2 left-3 size-4 -translate-y-1/2" />
        <Input
          value={searchQuery}
          onChange={(event) => onSearchQueryChange(event.target.value)}
          aria-label={t("pages.agent.skills.search_placeholder")}
          name="skills_filter_search"
          autoComplete="off"
          placeholder={t("pages.agent.skills.search_placeholder")}
          className="hover:bg-background/50 focus-visible:bg-background h-9 rounded-full border-transparent bg-transparent pl-9 shadow-none focus-visible:ring-1"
        />
      </div>

      <div className="bg-border/60 hidden h-6 w-px sm:block" />

      <Select value={sourceFilter} onValueChange={onSourceFilterChange}>
        <SelectTrigger className="hover:bg-background/50 focus:bg-background h-9 w-full sm:w-auto sm:min-w-[140px] rounded-full border-transparent bg-transparent shadow-none hover:ring-1 focus:ring-1">
          <SelectValue placeholder={t("pages.agent.skills.source_label")} />
        </SelectTrigger>
        <SelectContent align="end">
          <SelectItem value="all">
            {t("pages.agent.skills.origin.all")}
          </SelectItem>
          {availableOrigins.map((origin) => (
            <SelectItem key={origin} value={origin}>
              {getOriginLabel(origin, t)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      <div className="bg-border/60 hidden h-6 w-px sm:block" />

      <Select
        value={sortOrder}
        onValueChange={(value) => onSortOrderChange(value as SkillSortOption)}
      >
        <SelectTrigger className="hover:bg-background/50 focus:bg-background h-9 w-full sm:w-auto sm:min-w-[160px] rounded-full border-transparent bg-transparent shadow-none hover:ring-1 focus:ring-1">
          <div className="flex items-center gap-2">
            <span className="text-muted-foreground text-xs">
              {t("pages.agent.skills.sort_label", {
                defaultValue: "Sort by",
              })}
              :
            </span>
            <SelectValue />
          </div>
        </SelectTrigger>
        <SelectContent align="end">
          <SelectItem value="name-asc">
            {t("pages.agent.skills.sort.name_asc")}
          </SelectItem>
          <SelectItem value="name-desc">
            {t("pages.agent.skills.sort.name_desc")}
          </SelectItem>
          <SelectItem value="source">
            {t("pages.agent.skills.sort.source")}
          </SelectItem>
        </SelectContent>
      </Select>

      <div className="bg-border/60 hidden h-6 w-px sm:block" />

      <div className="inline-flex items-center rounded-full bg-zinc-100 p-0.5 dark:bg-zinc-800/90">
        <button
          type="button"
          aria-label={t("pages.agent.skills.layout_grouped", {
            defaultValue: "Grouped layout",
          })}
          aria-pressed={layoutMode === "grouped"}
          title={t("pages.agent.skills.layout_grouped", {
            defaultValue: "Grouped layout",
          })}
          className={cn(
            "rounded-full px-2.5 py-1.5 text-xs font-medium transition-all duration-200",
            layoutMode === "grouped"
              ? "bg-zinc-900 text-white shadow-xs dark:bg-zinc-100 dark:text-zinc-900"
              : "text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100",
          )}
          onClick={() => onLayoutModeChange("grouped")}
        >
          <IconLayoutList className="size-4" />
        </button>
        <button
          type="button"
          aria-label={t("pages.agent.skills.layout_grid", {
            defaultValue: "Grid layout",
          })}
          aria-pressed={layoutMode === "grid"}
          title={t("pages.agent.skills.layout_grid", {
            defaultValue: "Grid layout",
          })}
          className={cn(
            "rounded-full px-2.5 py-1.5 text-xs font-medium transition-all duration-200",
            layoutMode === "grid"
              ? "bg-zinc-900 text-white shadow-xs dark:bg-zinc-100 dark:text-zinc-900"
              : "text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100",
          )}
          onClick={() => onLayoutModeChange("grid")}
        >
          <IconLayoutGrid className="size-4" />
        </button>
      </div>
    </div>
  )
}
