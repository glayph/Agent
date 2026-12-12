import {
  IconActivityHeartbeat,
  IconCircleX,
  IconDatabaseExport,
  IconRefresh,
  IconRotateClockwise,
  IconSearch,
  IconShieldCheck,
} from "@tabler/icons-react"
import { useCallback, useEffect, useMemo, useState } from "react"
import { useTranslation } from "react-i18next"

import {
  type DeliveryReceipt,
  type FullHealthReport,
  type HealthStatus,
  type SafetyStatus,
  cancelRuntimeJob,
  clearSafeMode,
  createBackup,
  getFullHealthReport,
  getRuntimeDeliveries,
  getSystemHealthSamples,
  type SystemHealthSample,
  restartWatchdog,
  retryRuntimeJob,
  rollbackBackup,
  runDoctor,
  runSecretScan,
} from "@/api/safety"
import { notify } from "@/lib/notify"
import { PageHeader } from "@/app/layout/page-header"
import { FlowStatusPanel } from "@/features/health/components/flow-status-panel"
import { formatDateTime } from "@/lib/format"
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
import { Badge } from "@/shared/ui/badge"
import { Button } from "@/shared/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/shared/ui/card"
import {
  CompactActionRow,
  SectionPanel,
  StatusDot,
} from "@/shared/ui/minimal-primitives"
import { Separator } from "@/shared/ui/separator"
import { Skeleton } from "@/shared/ui/skeleton"

function statusVariant(status: SafetyStatus | HealthStatus) {
  if (status === "pass" || status === "healthy") return "default" as const
  if (status === "warn" || status === "degraded" || status === "unknown") {
    return "secondary" as const
  }
  return "destructive" as const
}

function statusTone(status: SafetyStatus | HealthStatus) {
  if (status === "pass" || status === "healthy") return "success" as const
  if (status === "warn" || status === "degraded" || status === "unknown") {
    return "warning" as const
  }
  return "danger" as const
}

function asArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? value as T[] : []
}

function normalizeHealthReport(value: FullHealthReport): FullHealthReport {
  // Older gateways and failed/partial checks can omit collection fields. The
  // page must show the rest of the report instead of crashing on .length/.map.
  const report = value as FullHealthReport & Record<string, any>
  return {
    ...report,
    doctor: {
      ...report.doctor,
      checks: asArray(report.doctor?.checks),
    },
    safeMode: {
      ...report.safeMode,
      reasons: asArray(report.safeMode?.reasons),
    },
    backups: asArray(report.backups).map((backup: any) => ({
      ...backup,
      entries: asArray(backup?.entries),
    })),
    migrations: asArray(report.migrations),
    watchdog: {
      ...report.watchdog,
      services: asArray(report.watchdog?.services),
    },
    jobs: {
      ...report.jobs,
      items: asArray(report.jobs?.items),
      stats: report.jobs?.stats && typeof report.jobs.stats === "object" ? report.jobs.stats : {},
    },
    performance: asArray(report.performance),
    audit: asArray(report.audit),
    secretScan: {
      ...report.secretScan,
      scannedFiles: typeof report.secretScan?.scannedFiles === "number" ? report.secretScan.scannedFiles : 0,
      fixedFiles: asArray(report.secretScan?.fixedFiles),
      findings: asArray(report.secretScan?.findings),
    },
    components: asArray(report.components),
  } as FullHealthReport
}

function StatCard({
  label,
  value,
  status,
}: {
  label: string
  value: string | number
  status: SafetyStatus | HealthStatus
}) {
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle className="flex items-center justify-between gap-2">
          <span className="truncate">{label}</span>
          <Badge variant={statusVariant(status)}>{status}</Badge>
        </CardTitle>
      </CardHeader>
      <CardContent>
        <div className="text-2xl font-semibold">{value}</div>
      </CardContent>
    </Card>
  )
}

function DeliveryReceiptRow({ receipt }: { receipt: DeliveryReceipt }) {
  const variant =
    receipt.status === "sent"
      ? "default"
      : receipt.status === "unknown_outcome" || receipt.status === "dead_letter"
        ? "destructive"
        : receipt.status === "waiting_approval"
          ? "secondary"
          : "outline"
  return (
    <div className="border-border/70 flex flex-col gap-1 rounded-md border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="truncate text-sm font-medium">{receipt.channel}</span>
        <Badge variant={variant}>{receipt.status}</Badge>
        <span className="text-muted-foreground text-xs">
          {receipt.attempts}/{receipt.maxAttempts} attempts · {receipt.id}
        </span>
      </div>
      {receipt.approvalRequired && (
        <div className="text-muted-foreground text-xs">
          Approval: {receipt.approvalRequestId ?? "pending request"}
        </div>
      )}
      {receipt.errorClass && (
        <div className="text-muted-foreground text-xs">
          Error class: {receipt.errorClass}
        </div>
      )}
      {receipt.nextAction && (
        <div className="text-muted-foreground text-xs">
          Next action: {receipt.nextAction}
        </div>
      )}
    </div>
  )
}

export function HealthPage() {
  const { t } = useTranslation()
  const [report, setReport] = useState<FullHealthReport | null>(null)
  const [deliveryReport, setDeliveryReport] = useState<{
    receipts: DeliveryReceipt[]
    stats: Record<string, number>
  } | null>(null)
  const [systemHealth, setSystemHealth] = useState<SystemHealthSample[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState<string | null>(null)
  const [statusMessage, setStatusMessage] = useState<{
    kind: "success" | "error"
    text: string
  } | null>(null)
  const [rollbackTarget, setRollbackTarget] = useState<
    FullHealthReport["backups"][number] | null
  >(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [reportResult, deliveriesResult, systemHealthResult] = await Promise.allSettled([
        getFullHealthReport(),
        getRuntimeDeliveries(),
        getSystemHealthSamples(),
      ])
      const failures: string[] = []
      if (reportResult.status === "fulfilled") {
        setReport(normalizeHealthReport(reportResult.value))
      } else {
        failures.push(`Health report: ${reportResult.reason instanceof Error ? reportResult.reason.message : String(reportResult.reason)}`)
      }
      if (deliveriesResult.status === "fulfilled") {
        setDeliveryReport(deliveriesResult.value)
      } else {
        failures.push(`Runtime deliveries: ${deliveriesResult.reason instanceof Error ? deliveriesResult.reason.message : String(deliveriesResult.reason)}`)
      }
      if (systemHealthResult.status === "fulfilled") {
        setSystemHealth(systemHealthResult.value.samples)
      } else {
        setSystemHealth([])
        failures.push(`System telemetry: ${systemHealthResult.reason instanceof Error ? systemHealthResult.reason.message : String(systemHealthResult.reason)}`)
      }
      if (failures.length > 0) {
        const message = failures.join(" · ")
        setStatusMessage({ kind: "error", text: message })
        notify.error(message, { id: "health-page:error:partial-load" })
      } else {
        setStatusMessage(null)
      }
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const jobCount = useMemo(
    () =>
      report
        ? Object.values(report.jobs.stats).reduce(
            (sum, value) => sum + value,
            0,
          )
        : 0,
    [report],
  )
  const latestSystemHealth = systemHealth.at(-1)
  const formatBytes = (value: number | null | undefined) => {
    if (typeof value !== "number" || !Number.isFinite(value)) return "—"
    const units = ["B", "KB", "MB", "GB", "TB"]
    let amount = value; let unit = 0
    while (amount >= 1024 && unit < units.length - 1) { amount /= 1024; unit += 1 }
    return `${amount.toFixed(amount >= 100 ? 0 : 1)} ${units[unit]}`
  }

  const deadLetterJobs = useMemo(
    () =>
      report
        ? report.jobs.items.filter((job) => job.status === "dead_letter")
        : [],
    [report],
  )

  const runAction = async (name: string, action: () => Promise<unknown>) => {
    setBusy(name)
    try {
      await action()
      const message = t("pages.health.completed")
      setStatusMessage({ kind: "success", text: message })
      notify.success(message, { id: "health-page:success:runAction" })
      await load()
    } catch (err) {
      const message =
        err instanceof Error ? err.message : t("pages.health.action_failed")
      setStatusMessage({ kind: "error", text: message })
      notify.error(message, { id: "health-page:error:runAction-2" })
    } finally {
      setBusy(null)
    }
  }

  const confirmRollback = () => {
    if (!rollbackTarget) {
      return
    }

    const backupId = rollbackTarget.id
    setRollbackTarget(null)
    void runAction("rollback", () => rollbackBackup(backupId))
  }

  return (
    <div className="flex h-full flex-col" data-miki-page="health">
      <PageHeader
        title={t("pages.health.title")}
        titleExtra={
          report && (
            <Badge variant={statusVariant(report.status)}>
              {report.status}
            </Badge>
          )
        }
      >
        <Button
          variant="outline"
          size="sm"
          onClick={() => void load()}
          disabled={loading}
          className="max-sm:size-8 max-sm:gap-0 max-sm:rounded-full max-sm:px-0"
          aria-label={t("pages.health.refresh")}
          title={t("pages.health.refresh")}
        >
          <IconRefresh className="size-4" />
          <span className="max-sm:hidden">{t("pages.health.refresh")}</span>
        </Button>
      </PageHeader>

      <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6" data-miki-page-body="true">
        <div className="mx-auto w-full max-w-6xl">
        {statusMessage && (
          <div
            className={
              statusMessage.kind === "error"
                ? "border-border bg-destructive/10 text-destructive mb-4 rounded-lg border px-3 py-2 text-sm"
                : "border-border bg-muted/60 text-foreground mb-4 rounded-lg border px-3 py-2 text-sm"
            }
            role={statusMessage.kind === "error" ? "alert" : "status"}
            aria-live={statusMessage.kind === "error" ? "assertive" : "polite"}
          >
            {statusMessage.text}
          </div>
        )}
        {loading && !report ? (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
            {Array.from({ length: 8 }).map((_, index) => (
              <Skeleton key={index} className="h-28 rounded-lg" />
            ))}
          </div>
        ) : report ? (
          <div className="flex flex-col gap-5">
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
              <StatCard
                label={t("pages.health.stats.doctor")}
                value={report.doctor.status}
                status={report.doctor.status}
              />
              <StatCard
                label={t("pages.health.stats.safe_mode")}
                value={
                  report.safeMode.enabled
                    ? t("pages.health.stats.active")
                    : t("pages.health.stats.off")
                }
                status={report.safeMode.enabled ? "degraded" : "healthy"}
              />
              <StatCard
                label={t("pages.health.stats.backups")}
                value={report.backups.length}
                status="healthy"
              />
              <StatCard
                label={t("pages.health.stats.secret_findings")}
                value={report.secretScan.findings.length}
                status={
                  report.secretScan.findings.length > 0 ? "degraded" : "healthy"
                }
              />
            </div>

            <SectionPanel
              title={t("pages.health.actions.title")}
              description={t("pages.health.actions.description")}
            >
              <CompactActionRow className="justify-start border-t-0 bg-transparent p-0">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy !== null}
                  onClick={() => void runAction("doctor", runDoctor)}
                >
                  <IconShieldCheck data-icon="inline-start" />
                  {t("pages.health.actions.doctor")}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy !== null}
                  onClick={() => void runAction("backup", createBackup)}
                >
                  <IconDatabaseExport data-icon="inline-start" />
                  {t("pages.health.actions.backup")}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy !== null}
                  onClick={() =>
                    void runAction("scan", () => runSecretScan(false))
                  }
                >
                  <IconSearch data-icon="inline-start" />
                  {t("pages.health.actions.scan")}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy !== null}
                  onClick={() => void runAction("watchdog", restartWatchdog)}
                >
                  <IconActivityHeartbeat data-icon="inline-start" />
                  {t("pages.health.actions.watchdog")}
                </Button>
                {report.safeMode.enabled && (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy !== null}
                    onClick={() =>
                      void runAction("clear-safe-mode", () => clearSafeMode())
                    }
                  >
                    <IconShieldCheck data-icon="inline-start" />
                    {t("pages.health.actions.clear_safe_mode", {
                      defaultValue: "Clear Safe Mode",
                    })}
                  </Button>
                )}
              </CompactActionRow>
            </SectionPanel>

            <FlowStatusPanel />

            <SectionPanel
              title="System resource telemetry"
              description={latestSystemHealth ? `Latest sample ${formatDateTime(new Date(latestSystemHealth.sampledAt).toISOString())} · ${systemHealth.length} retained samples` : "No persisted system-health samples yet"}
            >
              {latestSystemHealth ? (
                <div className="space-y-3">
                  <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
                    <StatCard label="Host load / CPU" value={latestSystemHealth.host.loadAvailable === false || latestSystemHealth.host.loadPerCpu == null ? "—" : `${latestSystemHealth.host.loadPerCpu.toFixed(2)}×`} status={latestSystemHealth.host.loadPerCpu != null && latestSystemHealth.host.loadPerCpu >= 2 ? "degraded" : "healthy"} />
                    <StatCard label="Free memory" value={latestSystemHealth.host.freeMemoryRatio == null ? "—" : `${(latestSystemHealth.host.freeMemoryRatio * 100).toFixed(1)}%`} status={latestSystemHealth.host.freeMemoryRatio != null && latestSystemHealth.host.freeMemoryRatio < 0.08 ? "degraded" : "healthy"} />
                    <StatCard label="Free disk" value={latestSystemHealth.host.freeDiskRatio == null ? "—" : `${(latestSystemHealth.host.freeDiskRatio * 100).toFixed(1)}%`} status={latestSystemHealth.host.freeDiskRatio != null && latestSystemHealth.host.freeDiskRatio < 0.05 ? "degraded" : "healthy"} />
                    <StatCard label="Resource waiters" value={`${latestSystemHealth.resources.waiting ?? 0} · oldest ${Math.round((latestSystemHealth.resources.oldestWaiterAgeMs ?? 0) / 1000)}s`} status={(latestSystemHealth.resources.waiting ?? 0) > 0 && (latestSystemHealth.resources.oldestWaiterAgeMs ?? 0) > 60_000 ? "degraded" : "healthy"} />
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                    <div className="border-border/60 bg-muted/25 rounded-lg border px-3 py-2.5 text-sm">
                      <div className="text-muted-foreground text-xs">Process RSS / Heap</div>
                      <div className="mt-0.5 font-medium tabular-nums">{formatBytes(latestSystemHealth.process.rssBytes)} · {formatBytes(latestSystemHealth.process.heapUsedBytes)}</div>
                    </div>
                    <div className="border-border/60 bg-muted/25 rounded-lg border px-3 py-2.5 text-sm">
                      <div className="text-muted-foreground text-xs">Process CPU</div>
                      <div className="mt-0.5 font-medium tabular-nums">{latestSystemHealth.process.cpuPercentOfOneCore == null ? "warming up" : `${latestSystemHealth.process.cpuPercentOfOneCore.toFixed(1)}% of one core`}</div>
                    </div>
                    <div className="border-border/60 bg-muted/25 rounded-lg border px-3 py-2.5 text-sm">
                      <div className="text-muted-foreground text-xs">Event-loop p99</div>
                      <div className="mt-0.5 font-medium tabular-nums">{latestSystemHealth.eventLoopP99Ms == null ? "—" : `${latestSystemHealth.eventLoopP99Ms} ms`}</div>
                    </div>
                    <div className="border-border/60 bg-muted/25 rounded-lg border px-3 py-2.5 text-sm">
                      <div className="text-muted-foreground text-xs">Active runs / leases</div>
                      <div className="mt-0.5 font-medium tabular-nums">{latestSystemHealth.runs.active ?? 0} · {latestSystemHealth.resources.activeLeases ?? 0}</div>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="text-muted-foreground text-sm">Telemetry will appear after the first Gateway health sample is stored.</div>
              )}
            </SectionPanel>

            <div className="grid gap-4 xl:grid-cols-2">
              <SectionPanel
                title={t("pages.health.sections.components")}
                description={formatDateTime(report.checkedAt)}
              >
                <div className="divide-border flex flex-col divide-y">
                  {report.components.map((component) => (
                    <div
                      key={component.name}
                      className="flex items-start justify-between gap-4 py-3 first:pt-0 last:pb-0"
                    >
                      <div className="min-w-0">
                        <div className="truncate text-sm font-medium">
                          {component.name}
                        </div>
                        <div className="text-muted-foreground text-sm">
                          {component.message}
                        </div>
                      </div>
                      <Badge variant={statusVariant(component.status)}>
                        {component.status}
                      </Badge>
                    </div>
                  ))}
                </div>
              </SectionPanel>

              <SectionPanel
                title={t("pages.health.sections.doctor_checks")}
                description={t("pages.health.checks_count", {
                  count: report.doctor.checks.length,
                })}
              >
                <div className="divide-border flex flex-col divide-y">
                  {report.doctor.checks.map((check) => (
                    <div
                      key={check.id}
                      className="flex items-start gap-3 py-3 first:pt-0 last:pb-0"
                    >
                      <StatusDot tone={statusTone(check.status)} />
                      <div className="min-w-0">
                        <div className="truncate text-sm font-medium">
                          {check.label}
                        </div>
                        <div className="text-muted-foreground text-sm">
                          {check.message}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </SectionPanel>
            </div>

            <div className="grid gap-4 xl:grid-cols-3">
              <SectionPanel
                title={t("pages.health.sections.backups")}
              >
                <div className="flex flex-col gap-3">
                  {report.backups.length === 0 ? (
                    <div className="text-muted-foreground text-sm">
                      {t("pages.health.no_backups")}
                    </div>
                  ) : (
                    report.backups.map((backup) => (
                      <div key={backup.id} className="flex items-center gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-medium">
                            {backup.id}
                          </div>
                          <div className="text-muted-foreground text-xs">
                            {t("pages.health.backup_entries", {
                              count: backup.entries.length,
                              date: formatDateTime(backup.createdAt),
                            })}
                          </div>
                        </div>
                        <Button
                          variant="outline"
                          size="xs"
                          disabled={busy !== null}
                          onClick={() => setRollbackTarget(backup)}
                        >
                          <IconRotateClockwise data-icon="inline-start" />
                          {t("pages.health.rollback")}
                        </Button>
                      </div>
                    ))
                  )}
                </div>
              </SectionPanel>

              <SectionPanel
                title={t("pages.health.sections.watchdog")}
                description={t("pages.health.probes_count", {
                  count: report.watchdog.services.length,
                })}
              >
                <div className="flex flex-col gap-3">
                  {report.watchdog.services.length === 0 ? (
                    <div className="text-muted-foreground text-sm">
                      {t("pages.health.no_probes")}
                    </div>
                  ) : (
                    report.watchdog.services.map((service) => (
                      <div
                        key={service.name}
                        className="flex items-start gap-3"
                      >
                        <StatusDot
                          tone={service.healthy ? "success" : "danger"}
                          label={service.healthy ? "healthy" : "failed"}
                        />
                        <div className="min-w-0">
                          <div className="truncate font-medium">
                            {service.name}
                          </div>
                          <div className="text-muted-foreground text-sm">
                            {service.lastMessage}
                          </div>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </SectionPanel>

              <SectionPanel
                title={t("pages.health.sections.queue_scan")}
                description={t("pages.health.jobs_total", { count: jobCount })}
              >
                <div className="flex flex-col gap-3">
                  <div className="flex flex-wrap gap-2">
                    {Object.entries(report.jobs.stats).map(([key, value]) => (
                      <Badge key={key} variant="outline">
                        {key}: {value}
                      </Badge>
                    ))}
                    <Badge
                      variant={
                        deadLetterJobs.length > 0 ? "destructive" : "outline"
                      }
                    >
                      {t("pages.health.dead_letters", {
                        count: deadLetterJobs.length,
                        defaultValue: "Dead letters: {{count}}",
                      })}
                    </Badge>
                  </div>
                  <div className="flex flex-col gap-2">
                    {report.jobs.items.length === 0 ? (
                      <div className="text-muted-foreground text-sm">
                        {t("pages.health.no_jobs", {
                          defaultValue: "No runtime jobs recorded.",
                        })}
                      </div>
                    ) : (
                      report.jobs.items.map((job) => {
                        const retryable = [
                          "failed",
                          "cancelled",
                          "dead_letter",
                        ].includes(job.status)
                        const cancellable = ![
                          "completed",
                          "cancelled",
                          "dead_letter",
                        ].includes(job.status)
                        return (
                          <div
                            key={job.id}
                            className="border-border/70 flex flex-col gap-2 rounded-md border p-3 sm:flex-row sm:items-center sm:justify-between"
                          >
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="truncate text-sm font-medium">
                                  {job.type}
                                </span>
                                <Badge variant="outline">{job.status}</Badge>
                                <span className="text-muted-foreground text-xs">
                                  {job.progress}% ·{" "}
                                  {formatDateTime(job.updatedAt)}
                                </span>
                              </div>
                              {job.error?.message && (
                                <div className="text-muted-foreground mt-1 line-clamp-2 text-xs">
                                  {job.error.message}
                                </div>
                              )}
                            </div>
                            <div className="flex shrink-0 gap-2">
                              <Button
                                variant="outline"
                                size="icon-sm"
                                title={t("pages.health.retry_job", {
                                  defaultValue: "Retry job",
                                })}
                                disabled={!retryable || busy !== null}
                                onClick={() =>
                                  void runAction(`retry-${job.id}`, () =>
                                    retryRuntimeJob(job.id),
                                  )
                                }
                              >
                                <IconRotateClockwise />
                              </Button>
                              <Button
                                variant="outline"
                                size="icon-sm"
                                title={t("pages.health.cancel_job", {
                                  defaultValue: "Cancel job",
                                })}
                                disabled={!cancellable || busy !== null}
                                onClick={() =>
                                  void runAction(`cancel-${job.id}`, () =>
                                    cancelRuntimeJob(job.id),
                                  )
                                }
                              >
                                <IconCircleX />
                              </Button>
                            </div>
                          </div>
                        )
                      })
                    )}
                  </div>
                  <Separator />
                  <div className="text-muted-foreground text-sm">
                    {t("pages.health.scan_summary", {
                      files: report.secretScan.scannedFiles,
                      findings: report.secretScan.findings.length,
                    })}
                  </div>
                  {report.secretScan.findings.map((finding) => (
                    <div
                      key={`${finding.file}:${finding.line}:${finding.pattern}`}
                    >
                      <div className="truncate text-sm font-medium">
                        {finding.file}:{finding.line}
                      </div>
                      <div className="text-muted-foreground text-xs">
                        {finding.pattern} - {finding.redactedPreview}
                      </div>
                    </div>
                  ))}
                </div>
              </SectionPanel>

              <SectionPanel
                title={t("pages.health.sections.delivery_recovery", {
                  defaultValue: "Delivery recovery",
                })}
                description={t("pages.health.delivery_summary", {
                  count: deliveryReport?.receipts.length ?? 0,
                  defaultValue: "{{count}} persisted delivery receipt(s)",
                })}
              >
                <div className="flex flex-col gap-3">
                  <div className="flex flex-wrap gap-2">
                    {Object.entries(deliveryReport?.stats ?? {}).map(
                      ([key, value]) => (
                        <Badge key={key} variant="outline">
                          {key}: {value}
                        </Badge>
                      ),
                    )}
                  </div>
                  {(deliveryReport?.receipts.length ?? 0) === 0 ? (
                    <div className="text-muted-foreground text-sm">
                      {t("pages.health.no_deliveries", {
                        defaultValue: "No persisted deliveries recorded.",
                      })}
                    </div>
                  ) : (
                    deliveryReport?.receipts.map((receipt) => (
                      <DeliveryReceiptRow key={receipt.id} receipt={receipt} />
                    ))
                  )}
                </div>
              </SectionPanel>
            </div>
          </div>
        ) : null}
        </div>
      </div>
      <AlertDialog
        open={Boolean(rollbackTarget)}
        onOpenChange={(isOpen) => {
          if (!isOpen) {
            setRollbackTarget(null)
          }
        }}
      >
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>
              {rollbackTarget
                ? t("pages.health.rollback_confirm", {
                    id: rollbackTarget.id,
                  })
                : t("pages.health.rollback")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("pages.health.rollback_confirm_desc", {
                defaultValue:
                  "This will restore the selected backup and may overwrite current runtime state.",
              })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={confirmRollback}>
              {t("pages.health.rollback")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
