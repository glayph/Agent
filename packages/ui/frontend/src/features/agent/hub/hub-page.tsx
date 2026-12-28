import { IconArrowLeft } from "@tabler/icons-react"
import { Link } from "@tanstack/react-router"
import { useTranslation } from "react-i18next"

import { PageHeader } from "@/app/layout/page-header"
import { Button } from "@/shared/ui/button"

import { ResultsPanel } from "./results-panel"
import { SearchPanel } from "./search-panel"
import { useHubMarketplace } from "./use-hub-marketplace"

export function HubPage() {
  const { t } = useTranslation()
  const hub = useHubMarketplace()

  return (
    <div className="flex h-full flex-col" data-miki-page="skills-discover">
      <PageHeader title={t("navigation.hub")} description={t("pages.agent.skills.marketplace_description")}>
        <Button
          asChild
          variant="outline"
          size="sm"
          className="max-sm:size-8 max-sm:gap-0 max-sm:rounded-full max-sm:px-0"
          aria-label={t("common.back", { defaultValue: "Back" })}
          title={t("common.back", { defaultValue: "Back" })}
        >
          <Link to="/agent/skills" search={{ view: undefined }}>
            <IconArrowLeft className="size-4" />
            <span className="max-sm:hidden">
              {t("common.back", { defaultValue: "Back" })}
            </span>
          </Link>
        </Button>
      </PageHeader>

      <div
        className="flex-1 overflow-auto px-4 py-4 sm:px-6 sm:py-6"
        data-miki-page-body="true"
        onScroll={hub.handleScroll}
      >
        <div className="mx-auto w-full max-w-6xl space-y-8">
          <section className="animate-in fade-in mx-auto flex w-full flex-col items-center space-y-8 duration-300 md:duration-500">
            <SearchPanel
              marketQuery={hub.marketQuery}
              canSearchMarketplace={hub.canSearchMarketplace}
              marketplaceUnavailableReason={hub.marketplaceUnavailableReason}
              isMarketSearchInitialLoading={hub.isMarketSearchInitialLoading}
              unavailableToolMessages={hub.unavailableToolMessages}
              onMarketQueryChange={hub.setMarketQuery}
              onSearchSubmit={hub.handleSearchSubmit}
            />

            <ResultsPanel
              canSearchMarketplace={hub.canSearchMarketplace}
              hasSubmittedQuery={hub.hasSubmittedQuery}
              submittedQuery={hub.submittedMarketQuery}
              marketResults={hub.marketResults}
              marketSearchError={hub.marketSearchError}
              marketplaceUnavailableReason={hub.marketplaceUnavailableReason}
              isMarketSearchInitialLoading={hub.isMarketSearchInitialLoading}
              isMarketSearchLoadingMore={hub.isMarketSearchLoadingMore}
              canInstallFromMarketplace={hub.canInstallFromMarketplace}
              getInstalledSkill={hub.getInstalledSkill}
              isInstallPending={hub.isInstallPending}
              onInstall={hub.handleInstall}
              onViewInstalled={hub.handleViewInstalled}
            />
          </section>
        </div>
      </div>
    </div>
  )
}
