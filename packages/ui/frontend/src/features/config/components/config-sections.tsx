import { IconChevronDown, IconClock, IconPlus, IconTrash } from "@tabler/icons-react"
import { Link } from "@tanstack/react-router"
import { useState } from "react"
import type { ReactNode } from "react"
import { useTranslation } from "react-i18next"

import {
  type CoreConfigForm,
  DM_SCOPE_OPTIONS,
  type LauncherForm,
  type MCPServerForm,
  type MCPServerType,
  type TurnProfileForm,
  type TurnProfileMode,
} from "@/features/config/components/form-model"
import { cn } from "@/lib/utils"
import { launcherFetch } from "@/api/http"
import { Field, SwitchCardField } from "@/shared/forms/shared-form"
import { Button } from "@/shared/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/shared/ui/card"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/shared/ui/collapsible"
import { Input } from "@/shared/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/shared/ui/select"
import { Textarea } from "@/shared/ui/textarea"

type UpdateCoreField = <K extends keyof CoreConfigForm>(
  key: K,
  value: CoreConfigForm[K],
) => void

type UpdateLauncherField = <K extends keyof LauncherForm>(
  key: K,
  value: LauncherForm[K],
) => void

interface ConfigSectionCardProps {
  title: string
  description?: string
  children: ReactNode
}

function ConfigSectionCard({
  title,
  description,
  children,
}: ConfigSectionCardProps) {
  return (
    <Card size="sm">
      <CardHeader className="border-border border-b">
        <CardTitle>{title}</CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
      </CardHeader>
      <CardContent className="pt-0">
        <div className="divide-border/70 divide-y">{children}</div>
      </CardContent>
    </Card>
  )
}

interface AgentDefaultsSectionProps {
  form: CoreConfigForm
  onFieldChange: UpdateCoreField
  onTurnProfileFieldChange: <K extends keyof TurnProfileForm>(
    key: K,
    value: TurnProfileForm[K],
  ) => void
}

export function AgentDefaultsSection({
  form,
  onFieldChange,
  onTurnProfileFieldChange,
}: AgentDefaultsSectionProps) {
  const { t } = useTranslation()
  const [contextOptionsOpen, setContextOptionsOpen] = useState(false)
  const modeLabel = (mode: TurnProfileMode) => {
    if (mode === "custom") return t("pages.config.turn_profile_mode_custom")
    if (mode === "off") return t("pages.config.turn_profile_mode_off")
    return t("pages.config.turn_profile_mode_default")
  }
  const renderModeSelect = ({
    value,
    onValueChange,
    allowCustom,
  }: {
    value: TurnProfileMode
    onValueChange: (mode: TurnProfileMode) => void
    allowCustom: boolean
  }) => (
    <Select
      value={value}
      onValueChange={(next) => onValueChange(next as TurnProfileMode)}
    >
      <SelectTrigger className="h-8">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="default">
          {t("pages.config.turn_profile_mode_default")}
        </SelectItem>
        <SelectItem value="off">
          {t("pages.config.turn_profile_mode_off")}
        </SelectItem>
        {allowCustom && (
          <SelectItem value="custom">
            {t("pages.config.turn_profile_mode_custom")}
          </SelectItem>
        )}
      </SelectContent>
    </Select>
  )
  const renderContextOption = ({
    label,
    description,
    select,
    allowList,
  }: {
    label: string
    description: string
    select: ReactNode
    allowList?: ReactNode
  }) => (
    <div className="border-border/60 bg-muted/20 rounded-md border p-2.5">
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <p className="text-[12px] leading-none font-semibold">{label}</p>
      </div>
      {select}
      <p className="text-muted-foreground mt-1.5 text-[11px] leading-4">
        {description}
      </p>
      {allowList && <div className="mt-2">{allowList}</div>}
    </div>
  )

  return (
    <ConfigSectionCard title={t("pages.config.sections.agent")}>
      <Field
        label={t("pages.config.workspace")}
        hint={t("pages.config.workspace_hint")}
        layout="setting-row"
      >
        <Input
          value={form.workspace}
          onChange={(event) => onFieldChange("workspace", event.target.value)}
          placeholder="~/.Miki/workspace"
        />
      </Field>

      <SwitchCardField
        label={t("pages.config.restrict_workspace")}
        hint={t("pages.config.restrict_workspace_hint")}
        layout="setting-row"
        checked={form.restrictToWorkspace}
        onCheckedChange={(checked) =>
          onFieldChange("restrictToWorkspace", checked)
        }
      />

      <SwitchCardField
        label={t("pages.config.bypass_restrictions")}
        hint={t("pages.config.bypass_restrictions_hint")}
        layout="setting-row"
        checked={form.bypassRestrictions}
        onCheckedChange={(checked) => {
          onFieldChange("bypassRestrictions", checked)
          if (checked) {
            if (!form.securityRiskAcceptance) onFieldChange("securityRiskAcceptance", true)
            if (!form.securityAuditLogging) onFieldChange("securityAuditLogging", true)
          }
        }}
      />

      {form.bypassRestrictions && (
        <div className="space-y-3 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3">
          <SwitchCardField
            label={t("pages.config.security_risk_acceptance", {
              defaultValue: "Acknowledge unrestricted access risk",
            })}
            hint={t("pages.config.security_risk_acceptance_hint", {
              defaultValue: "Required by runtime schema when bypass restrictions is enabled.",
            })}
            layout="setting-row"
            checked={form.securityRiskAcceptance}
            onCheckedChange={(checked) =>
              onFieldChange("securityRiskAcceptance", checked)
            }
          />
          <SwitchCardField
            label={t("pages.config.security_audit_logging", {
              defaultValue: "Enable security audit logging",
            })}
            hint={t("pages.config.security_audit_logging_hint", {
              defaultValue: "Records unrestricted tool actions to the audit log.",
            })}
            layout="setting-row"
            checked={form.securityAuditLogging}
            onCheckedChange={(checked) =>
              onFieldChange("securityAuditLogging", checked)
            }
          />
          <Field
            label={t("pages.config.security_approval_note", {
              defaultValue: "Approval note (min 12 chars)",
            })}
            hint={t("pages.config.security_approval_note_hint", {
              defaultValue: "Explain why unrestricted mode is enabled for this deployment.",
            })}
            layout="setting-row"
          >
            <Input
              value={form.securityApprovalNote}
              onChange={(event) =>
                onFieldChange("securityApprovalNote", event.target.value)
              }
              placeholder={t("pages.config.security_approval_note_placeholder", {
                defaultValue: "Owner accepts unrestricted mode for personal Miki deployment.",
              })}
            />
          </Field>
        </div>
      )}

      <SwitchCardField
        label={t("pages.config.auto_approve_all", {
          defaultValue: "Run tools without asking for approval",
        })}
        hint={t("pages.config.auto_approve_all_hint", {
          defaultValue:
            "When enabled, eligible tools run automatically. Keep this off to require approval prompts.",
        })}
        layout="setting-row"
        checked={form.autoApproveAll}
        onCheckedChange={(checked) => onFieldChange("autoApproveAll", checked)}
      />

      <SwitchCardField
        label={t("pages.config.split_on_marker")}
        hint={t("pages.config.split_on_marker_hint")}
        layout="setting-row"
        checked={form.splitOnMarker}
        onCheckedChange={(checked) => onFieldChange("splitOnMarker", checked)}
      />

      <SwitchCardField
        label={t("pages.config.tool_feedback_enabled")}
        hint={t("pages.config.tool_feedback_enabled_hint")}
        layout="setting-row"
        checked={form.toolFeedbackEnabled}
        onCheckedChange={(checked) =>
          onFieldChange("toolFeedbackEnabled", checked)
        }
      />

      {form.toolFeedbackEnabled && (
        <SwitchCardField
          label={t("pages.config.tool_feedback_separate_messages")}
          hint={t("pages.config.tool_feedback_separate_messages_hint")}
          layout="setting-row"
          checked={form.toolFeedbackSeparateMessages}
          onCheckedChange={(checked) =>
            onFieldChange("toolFeedbackSeparateMessages", checked)
          }
        />
      )}

      {form.toolFeedbackEnabled && (
        <Field
          label={t("pages.config.tool_feedback_max_args_length")}
          hint={t("pages.config.tool_feedback_max_args_length_hint")}
          layout="setting-row"
        >
          <Input
            type="number"
            min={0}
            value={form.toolFeedbackMaxArgsLength}
            onChange={(e) =>
              onFieldChange("toolFeedbackMaxArgsLength", e.target.value)
            }
          />
        </Field>
      )}

      <Field
        label={t("pages.config.max_completion_tokens")}
        hint={t("pages.config.max_completion_tokens_hint")}
        layout="setting-row"
      >
        <Input
          type="number"
          min={1}
          value={form.maxCompletionTokens}
          onChange={(e) => onFieldChange("maxCompletionTokens", e.target.value)}
        />
      </Field>

      <Field
        label={t("pages.config.context_window")}
        hint={t("pages.config.context_window_hint")}
        layout="setting-row"
      >
        <Input
          type="number"
          min={1024}
          value={form.contextWindow}
          onChange={(e) => onFieldChange("contextWindow", e.target.value)}
          placeholder="131072"
        />
      </Field>

      <Field
        label={t("pages.config.max_tool_iterations")}
        hint={t("pages.config.max_tool_iterations_hint")}
        layout="setting-row"
      >
        <p className="text-muted-foreground py-2 text-sm">
          {t("pages.config.max_tool_iterations_unlimited")}
        </p>
      </Field>

      <Field
        label={t("pages.config.summarize_threshold")}
        hint={t("pages.config.summarize_threshold_hint")}
        layout="setting-row"
      >
        <Input
          type="number"
          min={1}
          value={form.summarizeMessageThreshold}
          onChange={(e) =>
            onFieldChange("summarizeMessageThreshold", e.target.value)
          }
        />
      </Field>

      <Field
        label={t("pages.config.summarize_token_percent")}
        hint={t("pages.config.summarize_token_percent_hint")}
        layout="setting-row"
      >
        <Input
          type="number"
          min={1}
          max={100}
          value={form.summarizeTokenPercent}
          onChange={(e) =>
            onFieldChange("summarizeTokenPercent", e.target.value)
          }
        />
      </Field>

      <Field
        label={t("pages.config.turn_profile")}
        hint={t("pages.config.turn_profile_hint_compact", {
          defaultValue: "Choose what context each request carries.",
        })}
        layout="setting-row"
        controlClassName="md:max-w-[42rem]"
      >
        <div className="space-y-2">
          <SwitchCardField
            label={t("pages.config.turn_profile_enabled")}
            hint={t("pages.config.turn_profile_enabled_hint_compact", {
              defaultValue: "Apply this policy to every new turn.",
            })}
            checked={form.turnProfile.enabled}
            onCheckedChange={(checked) =>
              onTurnProfileFieldChange("enabled", checked)
            }
            transparent
          />

          <Collapsible
            open={contextOptionsOpen}
            onOpenChange={setContextOptionsOpen}
          >
            <CollapsibleTrigger asChild>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-auto min-h-8 w-full justify-between gap-2 px-2.5 py-1.5 text-left"
              >
                <span className="min-w-0">
                  <span className="block text-xs font-semibold">
                    {t("pages.config.turn_profile_options", {
                      defaultValue: "Context options",
                    })}
                  </span>
                  <span className="text-muted-foreground mt-0.5 block truncate text-[11px] leading-4">
                    {[
                      modeLabel(form.turnProfile.historyMode),
                      modeLabel(form.turnProfile.systemPromptMode),
                      modeLabel(form.turnProfile.skillsMode),
                      modeLabel(form.turnProfile.toolsMode),
                    ].join(" / ")}
                  </span>
                </span>
                <IconChevronDown
                  className={cn(
                    "text-muted-foreground size-4 shrink-0 transition-transform",
                    contextOptionsOpen && "rotate-180",
                  )}
                />
              </Button>
            </CollapsibleTrigger>
            <CollapsibleContent>
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                {renderContextOption({
                  label: t("pages.config.turn_profile_history"),
                  description: t(
                    "pages.config.turn_profile_history_hint_compact",
                    {
                      defaultValue: "Earlier messages for this turn.",
                    },
                  ),
                  select: renderModeSelect({
                    value: form.turnProfile.historyMode,
                    onValueChange: (mode) =>
                      onTurnProfileFieldChange(
                        "historyMode",
                        mode === "off" ? "off" : "default",
                      ),
                    allowCustom: false,
                  }),
                })}

                {renderContextOption({
                  label: t("pages.config.turn_profile_system_prompt"),
                  description: t(
                    "pages.config.turn_profile_system_prompt_hint_compact",
                    {
                      defaultValue:
                        "Identity, workspace, memory, and runtime context.",
                    },
                  ),
                  select: renderModeSelect({
                    value: form.turnProfile.systemPromptMode,
                    onValueChange: (mode) =>
                      onTurnProfileFieldChange(
                        "systemPromptMode",
                        mode === "off" ? "off" : "default",
                      ),
                    allowCustom: false,
                  }),
                })}

                {renderContextOption({
                  label: t("pages.config.turn_profile_skills"),
                  description: t(
                    "pages.config.turn_profile_skills_hint_compact",
                    {
                      defaultValue: "Skill prompts available to the turn.",
                    },
                  ),
                  select: renderModeSelect({
                    value: form.turnProfile.skillsMode,
                    onValueChange: (mode) =>
                      onTurnProfileFieldChange("skillsMode", mode),
                    allowCustom: true,
                  }),
                  allowList: form.turnProfile.skillsMode === "custom" && (
                    <Textarea
                      value={form.turnProfile.skillsAllowText}
                      onChange={(e) =>
                        onTurnProfileFieldChange(
                          "skillsAllowText",
                          e.target.value,
                        )
                      }
                      placeholder={t(
                        "pages.config.turn_profile_skills_allow_placeholder",
                      )}
                      className="min-h-16 font-mono text-xs"
                    />
                  ),
                })}

                {renderContextOption({
                  label: t("pages.config.turn_profile_tools"),
                  description: t(
                    "pages.config.turn_profile_tools_hint_compact",
                    {
                      defaultValue: "Tool access available to the turn.",
                    },
                  ),
                  select: renderModeSelect({
                    value: form.turnProfile.toolsMode,
                    onValueChange: (mode) =>
                      onTurnProfileFieldChange("toolsMode", mode),
                    allowCustom: true,
                  }),
                  allowList: form.turnProfile.toolsMode === "custom" && (
                    <Textarea
                      value={form.turnProfile.toolsAllowText}
                      onChange={(e) =>
                        onTurnProfileFieldChange(
                          "toolsAllowText",
                          e.target.value,
                        )
                      }
                      placeholder={t(
                        "pages.config.turn_profile_tools_allow_placeholder",
                      )}
                      className="min-h-16 font-mono text-xs"
                    />
                  ),
                })}
              </div>
            </CollapsibleContent>
          </Collapsible>
        </div>
      </Field>
    </ConfigSectionCard>
  )
}

interface ExecSectionProps {
  form: CoreConfigForm
  onFieldChange: UpdateCoreField
}

interface MCPSectionProps {
  form: CoreConfigForm
  onFieldChange: UpdateCoreField
  onAddServer: () => void
  onRemoveServer: (id: string) => void
  onServerFieldChange: <K extends keyof MCPServerForm>(
    id: string,
    key: K,
    value: MCPServerForm[K],
  ) => void
}

interface EvolutionSectionProps {
  form: CoreConfigForm
  onFieldChange: UpdateCoreField
}

export function EvolutionSection({
  form,
  onFieldChange,
}: EvolutionSectionProps) {
  const { t } = useTranslation()

  const [manualRunState, setManualRunState] = useState<"idle" | "running" | "complete" | "failed">("idle")
  const [manualRunDetail, setManualRunDetail] = useState("")
  const runEvolutionNow = async () => {
    setManualRunState("running")
    setManualRunDetail("")
    try {
      const response = await launcherFetch("/api/evolution/run", { method: "POST" })
      const body = await response.json() as { status?: string; error?: string }
      if (!response.ok) throw new Error(body.error || `Evolution run failed (${response.status}).`)
      setManualRunState("complete")
      setManualRunDetail(body.status || "completed")
    } catch (error) {
      setManualRunState("failed")
      setManualRunDetail(error instanceof Error ? error.message : t("pages.config.evolution_run_failed"))
    }
  }

  return (
    <ConfigSectionCard
      title={t("pages.config.sections.evolution")}
    >
      <Field label={t("pages.config.evolution_run_now")} hint={t("pages.config.evolution_run_now_hint")} layout="setting-row">
        <div className="flex flex-col items-start gap-2">
          <Button type="button" variant="outline" onClick={runEvolutionNow} disabled={!form.evolutionEnabled || manualRunState === "running"}>
            {manualRunState === "running" ? t("pages.config.evolution_run_running") : t("pages.config.evolution_run_now")}
          </Button>
          {manualRunDetail && <p className={manualRunState === "failed" ? "text-destructive text-xs" : "text-muted-foreground text-xs"}>{manualRunDetail}</p>}
        </div>
      </Field>
      <SwitchCardField
        label={t("pages.config.evolution_enabled")}
        hint={t("pages.config.evolution_enabled_hint")}
        layout="setting-row"
        checked={form.evolutionEnabled}
        onCheckedChange={(checked) =>
          onFieldChange("evolutionEnabled", checked)
        }
      />

      <Field
        label={t("pages.config.evolution_mode")}
        hint={t("pages.config.evolution_mode_hint")}
        layout="setting-row"
      >
        <Select
          value={form.evolutionMode}
          onValueChange={(value) => onFieldChange("evolutionMode", value)}
        >
          <SelectTrigger aria-label={t("pages.config.evolution_mode")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="observe">
              {t("pages.config.evolution_mode_observe")}
            </SelectItem>
            <SelectItem value="draft">
              {t("pages.config.evolution_mode_draft")}
            </SelectItem>
            <SelectItem value="apply">
              {t("pages.config.evolution_mode_apply")}
            </SelectItem>
          </SelectContent>
        </Select>
      </Field>

      <Field
        label={t("pages.config.evolution_state_dir")}
        hint={t("pages.config.evolution_state_dir_hint")}
        layout="setting-row"
      >
        <Input
          value={form.evolutionStateDir}
          onChange={(e) => onFieldChange("evolutionStateDir", e.target.value)}
          placeholder="e.g. /var/lib/Miki/evolution"
        />
      </Field>

      <Field
        label={t("pages.config.evolution_min_task_count")}
        hint={t("pages.config.evolution_min_task_count_hint")}
        layout="setting-row"
      >
        <Input
          type="number"
          min={1}
          value={form.evolutionMinTaskCount}
          onChange={(e) =>
            onFieldChange("evolutionMinTaskCount", e.target.value)
          }
        />
      </Field>

      <Field
        label={t("pages.config.evolution_min_success_ratio")}
        hint={t("pages.config.evolution_min_success_ratio_hint")}
        layout="setting-row"
      >
        <Input
          type="number"
          min={0.01}
          max={1}
          step="0.05"
          value={form.evolutionMinSuccessRatio}
          onChange={(e) =>
            onFieldChange("evolutionMinSuccessRatio", e.target.value)
          }
        />
      </Field>

      <Field
        label={t("pages.config.evolution_cold_path_trigger")}
        hint={t("pages.config.evolution_cold_path_trigger_hint")}
        layout="setting-row"
      >
        <Select
          value={form.evolutionColdPathTrigger}
          onValueChange={(value) =>
            onFieldChange("evolutionColdPathTrigger", value)
          }
        >
          <SelectTrigger
            aria-label={t("pages.config.evolution_cold_path_trigger")}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="after_turn">
              {t("pages.config.evolution_cold_path_after_turn")}
            </SelectItem>
            <SelectItem value="scheduled">
              {t("pages.config.evolution_cold_path_scheduled")}
            </SelectItem>
            <SelectItem value="manual">
              {t("pages.config.evolution_cold_path_manual")}
            </SelectItem>
          </SelectContent>
        </Select>
      </Field>

      {form.evolutionColdPathTrigger === "scheduled" && (
        <Field
          label={t("pages.config.evolution_cold_path_times")}
          hint={t("pages.config.evolution_cold_path_times_hint")}
          layout="setting-row"
        >
          <Textarea
            value={form.evolutionColdPathTimesText}
            placeholder={"03:00\n15:30"}
            className="min-h-[88px] font-mono text-xs"
            onChange={(e) =>
              onFieldChange("evolutionColdPathTimesText", e.target.value)
            }
          />
        </Field>
      )}
    </ConfigSectionCard>
  )
}

export function MCPSection({
  form,
  onFieldChange,
  onAddServer,
  onRemoveServer,
  onServerFieldChange,
}: MCPSectionProps) {
  const { t } = useTranslation()
  const [testingServer, setTestingServer] = useState<string | null>(null)
  const [testResult, setTestResult] = useState<Record<string, string>>({})

  const testServer = async (server: MCPServerForm) => {
    const name = server.name.trim()
    if (!name) return
    setTestingServer(server.id)
    try {
      const response = await launcherFetch("/api/mcp/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          config: server.type === "stdio"
            ? {
                enabled: server.enabled,
                type: "stdio",
                command: server.command.trim(),
                args: server.argsText.split(/\r?\n/).map((value) => value.trim()).filter(Boolean),
                env: JSON.parse(server.envText || "{}"),
                env_file: server.envFile.trim() || null,
                deferred: server.deferredOverride,
              }
            : {
                enabled: server.enabled,
                type: server.type,
                url: server.url.trim(),
                headers: JSON.parse(server.headersText || "{}"),
                deferred: server.deferredOverride,
              },
        }),
      })
      const body = (await response.json()) as { error?: string; status?: string; tools?: number }
      setTestResult((prev) => ({
        ...prev,
        [server.id]: response.ok
          ? body.status === "disabled" ? t("pages.config.mcp_server_disabled") : `Connected (${body.tools ?? 0} tools)`
          : body.error || body.status || `Failed (${response.status})`,
      }))
    } catch (error) {
      setTestResult((prev) => ({ ...prev, [server.id]: error instanceof Error ? error.message : "Connection failed" }))
    } finally {
      setTestingServer(null)
    }
  }

  return (
    <ConfigSectionCard
      title={t("pages.config.sections.mcp")}
    >
      <SwitchCardField
        label={t("pages.config.mcp_enabled")}
        hint={t("pages.config.mcp_enabled_hint")}
        layout="setting-row"
        checked={form.mcpEnabled}
        onCheckedChange={(checked) => onFieldChange("mcpEnabled", checked)}
      />

      {form.mcpEnabled && (
        <>
          <SwitchCardField
            label={t("pages.config.mcp_discovery_enabled")}
            hint={t("pages.config.mcp_discovery_enabled_hint")}
            layout="setting-row"
            checked={form.mcpDiscoveryEnabled}
            onCheckedChange={(checked) =>
              onFieldChange("mcpDiscoveryEnabled", checked)
            }
          />

          {form.mcpDiscoveryEnabled && (
            <>
              <Field
                label={t("pages.config.mcp_discovery_ttl")}
                hint={t("pages.config.mcp_discovery_ttl_hint")}
                layout="setting-row"
              >
                <Input
                  type="number"
                  min={1}
                  value={form.mcpDiscoveryTTL}
                  onChange={(e) =>
                    onFieldChange("mcpDiscoveryTTL", e.target.value)
                  }
                />
              </Field>

              <Field
                label={t("pages.config.mcp_discovery_max_results")}
                hint={t("pages.config.mcp_discovery_max_results_hint")}
                layout="setting-row"
              >
                <Input
                  type="number"
                  min={1}
                  value={form.mcpDiscoveryMaxSearchResults}
                  onChange={(e) =>
                    onFieldChange(
                      "mcpDiscoveryMaxSearchResults",
                      e.target.value,
                    )
                  }
                />
              </Field>

              <SwitchCardField
                label={t("pages.config.mcp_discovery_use_bm25")}
                hint={t("pages.config.mcp_discovery_use_bm25_hint")}
                layout="setting-row"
                checked={form.mcpDiscoveryUseBM25}
                disabled={
                  form.mcpDiscoveryUseBM25 && !form.mcpDiscoveryUseRegex
                }
                onCheckedChange={(checked) =>
                  onFieldChange("mcpDiscoveryUseBM25", checked)
                }
              />

              <SwitchCardField
                label={t("pages.config.mcp_discovery_use_regex")}
                hint={t("pages.config.mcp_discovery_use_regex_hint")}
                layout="setting-row"
                checked={form.mcpDiscoveryUseRegex}
                disabled={
                  form.mcpDiscoveryUseRegex && !form.mcpDiscoveryUseBM25
                }
                onCheckedChange={(checked) =>
                  onFieldChange("mcpDiscoveryUseRegex", checked)
                }
              />
            </>
          )}

          <Field
            label={t("pages.config.mcp_servers")}
            hint={t("pages.config.mcp_servers_hint")}
            layout="setting-row"
            controlClassName="md:max-w-2xl"
          >
            <div className="flex flex-col gap-3">
              {form.mcpServers.map((server) => (
                <div
                  key={server.id}
                  className="border-border rounded-md border p-3"
                >
                  <div className="mb-3 flex items-center justify-between">
                    <div className="text-sm font-medium">
                      {server.name.trim() || t("pages.config.mcp_server_new")}
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => onRemoveServer(server.id)}
                    >
                      <IconTrash className="size-4" />
                      {t("pages.config.mcp_server_remove")}
                    </Button>
                  </div>

                  <div className="grid gap-3 md:grid-cols-2">
                    <Input
                      value={server.name}
                      placeholder={t(
                        "pages.config.mcp_server_name_placeholder",
                      )}
                      aria-label={t("pages.config.mcp_server_name_placeholder")}
                      onChange={(e) =>
                        onServerFieldChange(server.id, "name", e.target.value)
                      }
                    />

                    <Select
                      value={server.type}
                      onValueChange={(value) =>
                        onServerFieldChange(
                          server.id,
                          "type",
                          value as MCPServerType,
                        )
                      }
                    >
                      <SelectTrigger
                        aria-label={t("pages.config.mcp_server_discovery_mode")}
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="stdio">stdio</SelectItem>
                        <SelectItem value="sse">sse</SelectItem>
                        <SelectItem value="http">http</SelectItem>
                      </SelectContent>
                    </Select>

                    <SwitchCardField
                      label={t("pages.config.mcp_server_enabled")}
                      layout="setting-row"
                      checked={server.enabled}
                      onCheckedChange={(checked) =>
                        onServerFieldChange(server.id, "enabled", checked)
                      }
                    />

                    <Select
                      value={
                        server.deferredOverride === null
                          ? "inherit"
                          : server.deferredOverride
                            ? "deferred"
                            : "eager"
                      }
                      onValueChange={(value) =>
                        onServerFieldChange(
                          server.id,
                          "deferredOverride",
                          value === "inherit" ? null : value === "deferred",
                        )
                      }
                    >
                      <SelectTrigger
                        aria-label={t("pages.config.mcp_server_discovery_mode")}
                      >
                        <SelectValue
                          placeholder={t(
                            "pages.config.mcp_server_discovery_mode",
                          )}
                        />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="inherit">
                          {t("pages.config.mcp_server_discovery_mode_inherit")}
                        </SelectItem>
                        <SelectItem value="deferred">
                          {t("pages.config.mcp_server_discovery_mode_deferred")}
                        </SelectItem>
                        <SelectItem value="eager">
                          {t("pages.config.mcp_server_discovery_mode_eager")}
                        </SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  {server.type !== "stdio" ? (
                    <div className="mt-3 grid gap-3">
                      <Input
                        value={server.url}
                        placeholder={t(
                          "pages.config.mcp_server_url_placeholder",
                        )}
                        aria-label={t(
                          "pages.config.mcp_server_url_placeholder",
                        )}
                        onChange={(e) =>
                          onServerFieldChange(server.id, "url", e.target.value)
                        }
                      />
                      <Textarea
                        value={server.headersText}
                        placeholder={t(
                          "pages.config.mcp_server_headers_placeholder",
                        )}
                        aria-label={t(
                          "pages.config.mcp_server_headers_placeholder",
                        )}
                        className="min-h-[88px] font-mono text-xs"
                        onChange={(e) =>
                          onServerFieldChange(
                            server.id,
                            "headersText",
                            e.target.value,
                          )
                        }
                      />
                    </div>
                  ) : (
                    <div className="mt-3 grid gap-3">
                      <Input
                        value={server.command}
                        placeholder={t(
                          "pages.config.mcp_server_command_placeholder",
                        )}
                        aria-label={t(
                          "pages.config.mcp_server_command_placeholder",
                        )}
                        onChange={(e) =>
                          onServerFieldChange(
                            server.id,
                            "command",
                            e.target.value,
                          )
                        }
                      />
                      <Input
                        value={server.envFile}
                        placeholder={t(
                          "pages.config.mcp_server_env_file_placeholder",
                        )}
                        aria-label={t(
                          "pages.config.mcp_server_env_file_placeholder",
                        )}
                        onChange={(e) =>
                          onServerFieldChange(
                            server.id,
                            "envFile",
                            e.target.value,
                          )
                        }
                      />
                      <Textarea
                        value={server.argsText}
                        placeholder={t(
                          "pages.config.mcp_server_args_placeholder",
                        )}
                        aria-label={t(
                          "pages.config.mcp_server_args_placeholder",
                        )}
                        className="min-h-[88px] font-mono text-xs"
                        onChange={(e) =>
                          onServerFieldChange(
                            server.id,
                            "argsText",
                            e.target.value,
                          )
                        }
                      />
                      <Textarea
                        value={server.envText}
                        placeholder={t(
                          "pages.config.mcp_server_env_placeholder",
                        )}
                        aria-label={t(
                          "pages.config.mcp_server_env_placeholder",
                        )}
                        className="min-h-[88px] font-mono text-xs"
                        onChange={(e) =>
                          onServerFieldChange(
                            server.id,
                            "envText",
                            e.target.value,
                          )
                        }
                      />
                    </div>
                  )}
                  <div className="mt-3 flex items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={!server.name.trim() || testingServer === server.id}
                      onClick={() => void testServer(server)}
                    >
                      {testingServer === server.id ? "Testing…" : "Test connection"}
                    </Button>
                    {testResult[server.id] && (
                      <span className="text-muted-foreground text-xs">{testResult[server.id]}</span>
                    )}
                  </div>
                </div>
              ))}

              <div>
                <Button type="button" variant="outline" onClick={onAddServer}>
                  <IconPlus className="size-4" />
                  {t("pages.config.mcp_server_add")}
                </Button>
              </div>
            </div>
          </Field>
        </>
      )}
    </ConfigSectionCard>
  )
}

export function ExecSection({ form, onFieldChange }: ExecSectionProps) {
  const { t } = useTranslation()
  const [testCommand, setTestCommand] = useState("")
  const [testResult, setTestResult] = useState<{
    allowed: boolean
    blocked: boolean
    matchedWhitelist: string | null
    matchedBlacklist: string | null
  } | null>(null)
  const [isLoading, setIsLoading] = useState(false)

  const testPatterns = async () => {
    if (!testCommand.trim()) {
      setTestResult(null)
      return
    }

    const allowPatterns = form.customAllowPatternsText
      .split("\n")
      .map((p) => p.trim())
      .filter((p) => p.length > 0)
    const denyPatterns = form.enableDenyPatterns
      ? form.customDenyPatternsText
          .split("\n")
          .map((p) => p.trim())
          .filter((p) => p.length > 0)
      : []

    setIsLoading(true)
    try {
      const res = await fetch("/api/config/test-command-patterns", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          allow_patterns: allowPatterns,
          deny_patterns: denyPatterns,
          enable_deny_patterns: form.enableDenyPatterns,
          command: testCommand,
        }),
      })
      const data = await res.json()
      setTestResult({
        allowed: data.allowed,
        blocked: data.blocked,
        matchedWhitelist: data.matched_whitelist ?? null,
        matchedBlacklist: data.matched_blacklist ?? null,
      })
    } catch {
      setTestResult(null)
    } finally {
      setIsLoading(false)
    }
  }

  return (
    <ConfigSectionCard title={t("pages.config.sections.exec")}>
      <SwitchCardField
        label={t("pages.config.exec_enabled")}
        hint={t("pages.config.exec_enabled_hint")}
        layout="setting-row"
        checked={form.execEnabled}
        onCheckedChange={(checked) => onFieldChange("execEnabled", checked)}
      />

      {form.execEnabled && (
        <>
          <SwitchCardField
            label={t("pages.config.allow_remote")}
            hint={t("pages.config.allow_remote_hint")}
            layout="setting-row"
            checked={form.allowRemote}
            onCheckedChange={(checked) => onFieldChange("allowRemote", checked)}
          />

          <SwitchCardField
            label={t("pages.config.enable_deny_patterns")}
            hint={t("pages.config.enable_deny_patterns_hint")}
            layout="setting-row"
            checked={form.enableDenyPatterns}
            onCheckedChange={(checked) =>
              onFieldChange("enableDenyPatterns", checked)
            }
          />

          {form.enableDenyPatterns && (
            <Field
              label={t("pages.config.custom_deny_patterns")}
              hint={t("pages.config.custom_deny_patterns_hint")}
              layout="setting-row"
              controlClassName="md:max-w-md"
            >
              <Textarea
                value={form.customDenyPatternsText}
                placeholder={t("pages.config.custom_patterns_placeholder")}
                className="min-h-[88px]"
                onChange={(e) =>
                  onFieldChange("customDenyPatternsText", e.target.value)
                }
              />
            </Field>
          )}

          <Field
            label={t("pages.config.custom_allow_patterns")}
            hint={t("pages.config.custom_allow_patterns_hint")}
            layout="setting-row"
            controlClassName="md:max-w-md"
          >
            <Textarea
              value={form.customAllowPatternsText}
              placeholder={t("pages.config.custom_patterns_placeholder")}
              className="min-h-[88px]"
              onChange={(e) =>
                onFieldChange("customAllowPatternsText", e.target.value)
              }
            />
          </Field>

          <Field
            label={t("pages.config.pattern_detector_title")}
            hint={t("pages.config.pattern_detector_hint")}
            layout="setting-row"
            controlClassName="md:max-w-md"
          >
            <div className="flex w-full flex-col gap-2">
              <div className="flex gap-2">
                <Input
                  value={testCommand}
                  placeholder={t(
                    "pages.config.pattern_detector_input_placeholder",
                  )}
                  onChange={(e) => setTestCommand(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      testPatterns()
                    }
                  }}
                />
                <Button onClick={testPatterns} disabled={isLoading}>
                  {t("pages.config.pattern_detector_test_button")}
                </Button>
              </div>
              {testResult && (
                <div
                  className={`rounded-md p-2 text-sm ${
                    testResult.allowed
                      ? "bg-green-500/10 text-green-600"
                      : testResult.blocked
                        ? "bg-red-500/10 text-red-600"
                        : "bg-muted text-muted-foreground"
                  }`}
                >
                  {testResult.allowed
                    ? `${t("pages.config.pattern_detector_result_allowed")}${testResult.matchedWhitelist ? ` (${testResult.matchedWhitelist})` : ""}`
                    : testResult.blocked
                      ? `${t("pages.config.pattern_detector_result_blocked")}${testResult.matchedBlacklist ? ` (${testResult.matchedBlacklist})` : ""}`
                      : t("pages.config.pattern_detector_result_no_match")}
                </div>
              )}
            </div>
          </Field>

          <Field
            label={t("pages.config.exec_timeout_seconds")}
            hint={t("pages.config.exec_timeout_seconds_hint")}
            layout="setting-row"
          >
            <Input
              type="number"
              min={0}
              value={form.execTimeoutSeconds}
              onChange={(e) =>
                onFieldChange("execTimeoutSeconds", e.target.value)
              }
            />
          </Field>
        </>
      )}
    </ConfigSectionCard>
  )
}

interface RuntimeSectionProps {
  form: CoreConfigForm
  onFieldChange: UpdateCoreField
}

export function RuntimeSection({ form, onFieldChange }: RuntimeSectionProps) {
  const { t } = useTranslation()
  const selectedDmScopeOption = DM_SCOPE_OPTIONS.find(
    (scope) => scope.value === form.dmScope,
  )

  return (
    <ConfigSectionCard title={t("pages.config.sections.runtime")}>
      <SwitchCardField
        label={t("pages.config.pre_action_double_check", { defaultValue: "Run a second verification before every action" })}
        hint={t("pages.config.pre_action_double_check_hint", { defaultValue: "Miki always performs one intent check before a task step or outbound message. Turn this on to add a second independent check. If any check is uncertain, the action is held. Turning this off keeps the default single check and does not disable permissions or security checks." })}
        layout="setting-row"
        checked={form.preActionDoubleCheck}
        onCheckedChange={(checked) => onFieldChange("preActionDoubleCheck", checked)}
      />

      <Field
        label={t("pages.config.session_scope")}
        hint={t("pages.config.session_scope_hint")}
        layout="setting-row"
      >
        <Select
          value={form.dmScope}
          onValueChange={(value) => onFieldChange("dmScope", value)}
        >
          <SelectTrigger className="w-full">
            <SelectValue>
              {selectedDmScopeOption
                ? t(
                    selectedDmScopeOption.labelKey,
                    selectedDmScopeOption.labelDefault,
                  )
                : form.dmScope}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {DM_SCOPE_OPTIONS.map((scope) => (
              <SelectItem key={scope.value} value={scope.value}>
                <div className="flex flex-col gap-0.5">
                  <span className="font-medium">{t(scope.labelKey)}</span>
                  <span className="text-muted-foreground text-xs">
                    {t(scope.descKey)}
                  </span>
                </div>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>

      <SwitchCardField
        label={t("pages.config.heartbeat_enabled")}
        hint={t("pages.config.heartbeat_enabled_hint")}
        layout="setting-row"
        checked={form.heartbeatEnabled}
        onCheckedChange={(checked) =>
          onFieldChange("heartbeatEnabled", checked)
        }
      />

      {form.heartbeatEnabled && (
        <Field
          label={t("pages.config.heartbeat_interval")}
          hint={t("pages.config.heartbeat_interval_hint")}
          layout="setting-row"
        >
          <Input
            type="number"
            min={5}
            max={86400}
            step={1}
            value={form.heartbeatInterval}
            onChange={(e) => onFieldChange("heartbeatInterval", e.target.value)}
          />
        </Field>
      )}
    </ConfigSectionCard>
  )
}

export function CronSection() {
  const { t } = useTranslation()
  return (
    <ConfigSectionCard title={t("pages.config.sections.cron")}>
      <div className="flex flex-col gap-3 py-2 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-muted-foreground text-sm">
          {t("pages.config.cron_goal_only_note")}
        </p>
        <Button asChild variant="outline" size="sm" className="shrink-0">
          <Link to="/agent/activity">
            <IconClock className="size-4" aria-hidden="true" />
            <span>
              {t("pages.config.manage_schedules", {
                defaultValue: "Manage scheduled tasks",
              })}
            </span>
          </Link>
        </Button>
      </div>
    </ConfigSectionCard>
  )
}

interface LauncherSectionProps {
  launcherForm: LauncherForm
  onFieldChange: UpdateLauncherField
  disabled: boolean
}

export function LauncherSection({
  launcherForm,
  onFieldChange,
  disabled,
}: LauncherSectionProps) {
  const { t } = useTranslation()
  // Keep password inputs read-only until focused so browser password managers
  // do not autofill currentDashboardPassword and block saving unrelated settings.
  const [passwordFieldsUnlocked, setPasswordFieldsUnlocked] = useState(false)

  return (
    <ConfigSectionCard
      title={t("pages.config.sections.launcher")}
    >
      <Field
        label={t("pages.config.dashboard_current_password")}
        hint={t("pages.config.dashboard_current_password_hint")}
        layout="setting-row"
        controlClassName="md:max-w-md"
      >
        <Input
          type="password"
          name="miki-current-dashboard-password"
          value={launcherForm.currentDashboardPassword}
          disabled={disabled}
          readOnly={!passwordFieldsUnlocked}
          autoComplete="new-password"
          data-lpignore="true"
          data-1p-ignore="true"
          placeholder={t("pages.config.dashboard_current_password_placeholder")}
          onFocus={() => setPasswordFieldsUnlocked(true)}
          onChange={(e) =>
            onFieldChange("currentDashboardPassword", e.target.value)
          }
        />
      </Field>

      <Field
        label={t("pages.config.dashboard_password")}
        hint={t("pages.config.dashboard_password_hint")}
        layout="setting-row"
        controlClassName="md:max-w-md"
      >
        <Input
          type="password"
          name="miki-new-dashboard-password"
          value={launcherForm.dashboardPassword}
          disabled={disabled}
          readOnly={!passwordFieldsUnlocked}
          autoComplete="new-password"
          data-lpignore="true"
          data-1p-ignore="true"
          placeholder={t("pages.config.dashboard_password_placeholder")}
          onFocus={() => setPasswordFieldsUnlocked(true)}
          onChange={(e) => onFieldChange("dashboardPassword", e.target.value)}
        />
      </Field>

      <Field
        label={t("pages.config.dashboard_session_timeout", {
          defaultValue: "Dashboard session timeout (minutes)",
        })}
        hint={t("pages.config.dashboard_session_timeout_hint", {
          defaultValue:
            "Sessions expire after this many minutes (default 1440, or 24 hours). Use the separate switch to explicitly disable expiry.",
        })}
        layout="setting-row"
      >
        <Input
          type="number"
          min={1}
          max={31 * 24 * 60}
          step={1}
          value={launcherForm.sessionTimeoutMinutes}
          disabled={disabled || launcherForm.sessionNoExpiry}
          onChange={(e) =>
            onFieldChange("sessionTimeoutMinutes", e.target.value)
          }
        />
      </Field>

      <SwitchCardField
        label={t("pages.config.session_no_expiry", { defaultValue: "Never expire dashboard sessions" })}
        hint={t("pages.config.session_no_expiry_hint", { defaultValue: "Not recommended on a device reachable from other networks. This is an explicit security-sensitive exception." })}
        layout="setting-row"
        checked={launcherForm.sessionNoExpiry}
        disabled={disabled}
        onCheckedChange={(checked) => onFieldChange("sessionNoExpiry", checked)}
      />

      {launcherForm.dashboardPassword.trim() !== "" && (
        <Field
          label={t("pages.config.dashboard_password_confirm")}
          hint={t("pages.config.dashboard_password_confirm_hint")}
          layout="setting-row"
          controlClassName="md:max-w-md"
        >
          <Input
            type="password"
            value={launcherForm.dashboardPasswordConfirm}
            disabled={disabled}
            autoComplete="new-password"
            placeholder={t(
              "pages.config.dashboard_password_confirm_placeholder",
            )}
            onChange={(e) =>
              onFieldChange("dashboardPasswordConfirm", e.target.value)
            }
          />
        </Field>
      )}

      <SwitchCardField
        label={t("pages.config.lan_access")}
        hint={t("pages.config.lan_access_hint")}
        layout="setting-row"
        checked={launcherForm.publicAccess}
        disabled={disabled}
        onCheckedChange={(checked) => onFieldChange("publicAccess", checked)}
      />

      <Field
        label={t("pages.config.server_port")}
        hint={t("pages.config.server_port_hint")}
        layout="setting-row"
      >
        <Input
          type="number"
          min={1}
          max={65535}
          value={launcherForm.port}
          disabled={disabled}
          onChange={(e) => onFieldChange("port", e.target.value)}
        />
      </Field>

      <Field
        label={t("pages.config.allowed_cidrs")}
        hint={t("pages.config.allowed_cidrs_hint")}
        layout="setting-row"
        controlClassName="md:max-w-md"
      >
        <Textarea
          value={launcherForm.allowedCIDRsText}
          disabled={disabled}
          placeholder={t("pages.config.allowed_cidrs_placeholder")}
          className="min-h-[88px]"
          onChange={(e) => onFieldChange("allowedCIDRsText", e.target.value)}
        />
      </Field>
    </ConfigSectionCard>
  )
}

interface DevicesSectionProps {
  autoStartEnabled: boolean
  autoStartHint: string
  autoStartDisabled: boolean
  onAutoStartChange: (checked: boolean) => void
}

export function DevicesSection({
  autoStartEnabled,
  autoStartHint,
  autoStartDisabled,
  onAutoStartChange,
}: DevicesSectionProps) {
  const { t } = useTranslation()

  return (
    <ConfigSectionCard
      title={t("pages.config.sections.devices")}
    >
      <p className="text-muted-foreground py-3 text-sm">
        {t("pages.config.devices_not_available")}
      </p>
      <SwitchCardField
        label={t("pages.config.autostart_label")}
        hint={autoStartHint}
        layout="setting-row"
        checked={autoStartEnabled}
        disabled={autoStartDisabled}
        onCheckedChange={onAutoStartChange}
      />
    </ConfigSectionCard>
  )
}
