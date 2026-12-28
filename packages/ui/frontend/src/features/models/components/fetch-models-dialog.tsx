import { IconDownload, IconLoader2 } from "@tabler/icons-react"
import { memo, useCallback, useEffect, useState } from "react"
import { useTranslation } from "react-i18next"

import {
  type ModelProviderOption,
  type UpstreamModel,
  fetchUpstreamModels,
} from "@/api/models"
import { useIncrementalList } from "@/hooks/use-incremental-list"
import { Button } from "@/shared/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog"
import { Input } from "@/shared/ui/input"

import {
  getCanonicalProviderKey,
  getProviderCatalogMap,
} from "./provider-registry"
import { createEmptyModelSelection, toggleVisibleModelSelection } from "./model-selection"

const FetchedModelRow = memo(function FetchedModelRow({
  model,
  selected,
  alreadyAdded,
  onToggle,
}: {
  model: UpstreamModel
  selected: boolean
  alreadyAdded: boolean
  onToggle: (id: string) => void
}) {
  const { t } = useTranslation()
  return (
    <label className={`flex items-center gap-2 rounded-sm px-2 py-1.5 text-sm ${alreadyAdded ? "text-muted-foreground cursor-not-allowed opacity-60" : "hover:bg-accent cursor-pointer"}`}>
      <input
        type="checkbox"
        checked={selected}
        disabled={alreadyAdded}
        onChange={() => onToggle(model.id)}
        className="size-3.5"
      />
      <span className="font-mono text-xs">{model.id}</span>
      {alreadyAdded && (
        <span className="ml-auto text-[10px]">{t("models.fetch.alreadyAdded")}</span>
      )}
      {model.owned_by && (
        <span className="text-muted-foreground ml-auto text-xs">
          {model.owned_by}
        </span>
      )}
    </label>
  )
})

interface FetchModelsDialogProps {
  open: boolean
  onClose: () => void
  onFill: (models: string[]) => void
  provider: string
  apiKey: string
  apiBase: string
  modelIndex?: number
  backendOptions?: ModelProviderOption[]
  alreadyAddedModelIds?: string[]
}

export function FetchModelsDialog({
  open,
  onClose,
  onFill,
  provider,
  apiKey,
  apiBase,
  modelIndex,
  backendOptions,
  alreadyAddedModelIds = [],
}: FetchModelsDialogProps) {
  const { t } = useTranslation()
  const [fetching, setFetching] = useState(false)
  const [models, setModels] = useState<UpstreamModel[]>([])
  const [selected, setSelected] = useState<Set<string>>(createEmptyModelSelection)
  const [error, setError] = useState("")
  const [filter, setFilter] = useState("")

  const canonicalProvider = getCanonicalProviderKey(provider, backendOptions)
  const providerDef =
    getProviderCatalogMap(backendOptions).get(canonicalProvider)
  const needsKey = providerDef?.requiresApiKey !== false
  const hasKey = !!apiKey || modelIndex !== undefined

  const handleFetch = useCallback(async () => {
    setFetching(true)
    setError("")
    setModels([])
    setSelected(createEmptyModelSelection())
    try {
      const res = await fetchUpstreamModels({
        provider: canonicalProvider,
        api_key: apiKey,
        api_base: apiBase,
        model_index: modelIndex,
      })
      setModels(res.models)
      // Keep every fetched option unselected so the user explicitly chooses models.
      setSelected(createEmptyModelSelection())
    } catch (e) {
      setError(e instanceof Error ? e.message : t("models.fetch.failed"))
    } finally {
      setFetching(false)
    }
  }, [canonicalProvider, apiKey, apiBase, modelIndex, t])

  // Auto-fetch when dialog opens (skip if provider requires API key but none is set)
  useEffect(() => {
    if (open && provider && !(needsKey && !hasKey)) {
      handleFetch()
    }
  }, [open, provider, hasKey, needsKey, handleFetch])

  const handleFill = () => {
    onFill(Array.from(selected))
    handleClose()
  }

  const handleClose = () => {
    setModels([])
    setSelected(createEmptyModelSelection())
    setError("")
    setFilter("")
    onClose()
  }

  const toggleModel = useCallback((id: string) => {
    if (alreadyAddedModelIds.includes(id)) return
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [alreadyAddedModelIds])

  const toggleAll = () => {
    const visibleIds = filteredModels.map((model) => model.id)
    setSelected((previous) =>
      toggleVisibleModelSelection(previous, visibleIds, alreadyAddedModelIds),
    )
  }

  const filteredModels = filter
    ? models.filter((m) => m.id.toLowerCase().includes(filter.toLowerCase()))
    : models
  const selectableFilteredModels = filteredModels.filter(
    (model) => !alreadyAddedModelIds.includes(model.id),
  )
  const {
    hiddenCount,
    showMore,
    visibleItems: visibleModels,
  } = useIncrementalList({
    items: filteredModels,
    initialCount: 100,
    step: 100,
    resetKey: `${canonicalProvider}:${filter}`,
  })

  return (
    <Dialog open={open} onOpenChange={(v) => !v && handleClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <IconDownload className="size-5" />
            {t("models.fetch.title")}
          </DialogTitle>
          <DialogDescription>
            {t("models.fetch.description")}
            {provider && (
              <span className="mt-1 block font-mono text-xs">
                {t("models.fetch.providerLabel")} {canonicalProvider}
                {apiBase && ` | ${apiBase}`}
              </span>
            )}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          {needsKey && !hasKey && (
            <div className="rounded-lg border border-yellow-500/30 bg-yellow-500/10 p-3 text-sm text-yellow-700 dark:text-yellow-400">
              {t("models.fetch.needApiKey")}
            </div>
          )}

          {fetching && (
            <div className="text-muted-foreground flex items-center justify-center gap-2 py-8">
              <IconLoader2 className="size-5 animate-spin" />
              <span>{t("models.fetch.fetching")}</span>
            </div>
          )}

          {error && (
            <div className="space-y-2">
              <div
                className="bg-destructive/10 text-destructive rounded-lg p-3 text-sm"
                role="alert"
              >
                {error}
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={handleFetch}
                className="w-full"
              >
                {t("models.fetch.retry")}
              </Button>
            </div>
          )}

          {models.length > 0 && (
            <>
              <Input
                aria-label={t("models.fetch.filterPlaceholder")}
                name="fetch_models_filter"
                autoComplete="off"
                placeholder={t("models.fetch.filterPlaceholder")}
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                className="h-8"
              />
              <div className="text-muted-foreground flex items-center justify-between text-xs">
                <span>
                  {t("models.fetch.found", { count: models.length })}
                  {` · ${t("models.fetch.selectedCount", { count: selected.size })}`}
                  {filter &&
                    ` ${t("models.fetch.shown", { count: filteredModels.length })}`}
                </span>
                <button
                  type="button"
                  onClick={toggleAll}
                  className="text-primary hover:underline"
                >
                  {selectableFilteredModels.length > 0 &&
                  selectableFilteredModels.every((model) => selected.has(model.id))
                    ? t("models.fetch.deselectAll")
                    : t("models.fetch.selectAll")}
                </button>
              </div>
              <div className="max-h-[300px] space-y-1 overflow-y-auto rounded-md border p-2">
                {visibleModels.map((model) => (
                  <FetchedModelRow
                    key={model.id}
                    model={model}
                    selected={selected.has(model.id)}
                    alreadyAdded={alreadyAddedModelIds.includes(model.id)}
                    onToggle={toggleModel}
                  />
                ))}
                {hiddenCount > 0 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="w-full"
                    onClick={showMore}
                  >
                    {t("common.showMore", { count: hiddenCount })}
                  </Button>
                )}
              </div>
            </>
          )}
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={handleClose}>
            {t("common.cancel")}
          </Button>
          {models.length > 0 && (
            <Button onClick={handleFill} disabled={selected.size === 0}>
              {t("models.fetch.addSelected", { count: selected.size })}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
