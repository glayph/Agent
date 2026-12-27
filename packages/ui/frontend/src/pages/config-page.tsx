import { IconCode, IconDeviceFloppy, IconPuzzle, IconTag } from "@tabler/icons-react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { useEffect, useState } from "react"
import { useTranslation } from "react-i18next"

import { notify } from "@/lib/notify"
import { patchAppConfig, resetAppConfig } from "@/api/channels"
import { launcherFetch } from "@/api/http"
import { postLauncherDashboardPassword } from "@/api/launcher-auth"
import {
  getAutoStartStatus,
  getLauncherConfig,
  getSystemVersionInfo,
  setAutoStartEnabled as updateAutoStartEnabled,
  setLauncherConfig as updateLauncherConfig,
} from "@/api/system"
import { ConfigChangeNotice } from "@/app/layout/config-change-notice"
import { RawConfigPage } from "@/features/config/components/raw-config-page"
import { PageHeader } from "@/app/layout/page-header"
import {
  AgentDefaultsSection,
  CronSection,
  DevicesSection,
  EvolutionSection,
  ExecSection,
  LauncherSection,
  MCPSection,
  RuntimeSection,
} from "@/features/config/components/config-sections"
import {
  type CoreConfigForm,
  EMPTY_FORM,
  EMPTY_LAUNCHER_FORM,
  type LauncherForm,
  type MCPServerForm,
  type TurnProfileForm,
  buildFormFromConfig,
  parseCIDRText,
  parseFloatField,
  parseIntField,
  parseJSONObjectField,
  parseMultilineList,
  parseOptionalPositiveIntField,
} from "@/features/config/components/form-model"
import { useUnsavedChangesGuard } from "@/hooks/use-unsaved-changes-guard"
import { showSaveSuccessOrRestartToast } from "@/lib/restart-required"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/shared/ui/alert-dialog"
import { Badge } from "@/shared/ui/badge"
import { Button } from "@/shared/ui/button"
import { refreshGatewayState } from "@/store/gateway"

function assertValidRegexPatterns(patterns: string[], label: string): void {
  for (const pattern of patterns) {
    try {
      new RegExp(pattern)
    } catch {
      throw new Error(`${label} contains an invalid regular expression: ${pattern}`)
    }
  }
}

function buildStringMapMergePatch(
  next: Record<string, string>,
  previous: Record<string, string>,
): Record<string, string | null> {
  const patch: Record<string, string | null> = { ...next }

  for (const key of Object.keys(previous)) {
    if (!(key in next)) {
      patch[key] = null
    }
  }

  return patch
}

function buildTurnProfilePatch(
  profile: TurnProfileForm,
): Record<string, unknown> {
  const result: Record<string, unknown> = {
    enabled: profile.enabled,
    history: { mode: profile.historyMode },
    system_prompt: { mode: profile.systemPromptMode },
    skills: { mode: profile.skillsMode },
    tools: { mode: profile.toolsMode },
  }

  if (profile.skillsMode === "custom") {
    result.skills = {
      mode: "custom",
      allow: parseMultilineList(profile.skillsAllowText),
    }
  }
  if (profile.toolsMode === "custom") {
    result.tools = {
      mode: "custom",
      allow: parseMultilineList(profile.toolsAllowText),
    }
  }

  return result
}

/** Picks the view first; each view owns its hooks so none run after a conditional return. */
export function ConfigPage() {
  if (new URLSearchParams(globalThis.location.search).get("view") === "raw") {
    return <RawConfigPage />
  }
  return <ConfigFormView />
}

function ConfigFormView() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [form, setForm] = useState<CoreConfigForm>(EMPTY_FORM)
  const [baseline, setBaseline] = useState<CoreConfigForm>(EMPTY_FORM)
  const [launcherForm, setLauncherForm] =
    useState<LauncherForm>(EMPTY_LAUNCHER_FORM)
  const [launcherBaseline, setLauncherBaseline] =
    useState<LauncherForm>(EMPTY_LAUNCHER_FORM)
  const [autoStartEnabled, setAutoStartEnabled] = useState(false)
  const [autoStartBaseline, setAutoStartBaseline] = useState(false)
  const [saving, setSaving] = useState(false)
  const [showFactoryResetDialog, setShowFactoryResetDialog] = useState(false)

  const { data, isLoading, error } = useQuery({
    queryKey: ["config"],
    queryFn: async () => {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 5000)
      try {
        const res = await launcherFetch("/api/config", {
          signal: controller.signal,
        })
        if (!res.ok) {
          throw new Error("Failed to load config")
        }
        return res.json()
      } finally {
        clearTimeout(timer)
      }
    },
  })

  const { data: launcherConfig, isLoading: isLauncherLoading } = useQuery({
    queryKey: ["system", "launcher-config"],
    queryFn: getLauncherConfig,
  })

  const { data: versionInfo } = useQuery({
    queryKey: ["system", "version"],
    queryFn: getSystemVersionInfo,
    staleTime: 5 * 60 * 1000,
  })

  const {
    data: autoStartStatus,
    isLoading: isAutoStartLoading,
    error: autoStartError,
  } = useQuery({
    queryKey: ["system", "autostart"],
    queryFn: getAutoStartStatus,
  })

  useEffect(() => {
    if (!data) return
    const parsed = buildFormFromConfig(data)
    setForm(parsed)
    setBaseline(parsed)
  }, [data])

  useEffect(() => {
    if (!launcherConfig) return
    const parsed: LauncherForm = {
      port: String(launcherConfig.port),
      publicAccess: launcherConfig.public,
      allowedCIDRsText: (launcherConfig.allowed_cidrs ?? []).join("\n"),
      sessionTimeoutMinutes: String(
        launcherConfig.session_timeout_minutes ?? 1440,
      ),
      sessionNoExpiry: launcherConfig.session_no_expiry === true,
      currentDashboardPassword: "",
      dashboardPassword: "",
      dashboardPasswordConfirm: "",
    }
    setLauncherForm(parsed)
    setLauncherBaseline(parsed)
  }, [launcherConfig])

  useEffect(() => {
    if (!autoStartStatus) return
    setAutoStartEnabled(autoStartStatus.enabled)
    setAutoStartBaseline(autoStartStatus.enabled)
  }, [autoStartStatus])

  const configDirty = JSON.stringify(form) !== JSON.stringify(baseline)
  const launcherSettingsDirty =
    launcherForm.port !== launcherBaseline.port ||
    launcherForm.publicAccess !== launcherBaseline.publicAccess ||
    launcherForm.allowedCIDRsText !== launcherBaseline.allowedCIDRsText ||
    launcherForm.sessionTimeoutMinutes !==
      launcherBaseline.sessionTimeoutMinutes ||
    launcherForm.sessionNoExpiry !== launcherBaseline.sessionNoExpiry
  const launcherPasswordDirty =
    launcherForm.currentDashboardPassword.trim() !== "" ||
    launcherForm.dashboardPassword.trim() !== "" ||
    launcherForm.dashboardPasswordConfirm.trim() !== ""
  const launcherDirty = launcherSettingsDirty || launcherPasswordDirty
  const autoStartDirty = autoStartEnabled !== autoStartBaseline
  const isDirty = configDirty || launcherDirty || autoStartDirty
  useUnsavedChangesGuard(isDirty)

  const autoStartSupported = autoStartStatus?.supported !== false
  const autoStartHint = autoStartError
    ? t("pages.config.autostart_load_error")
    : !autoStartSupported
      ? t("pages.config.autostart_unsupported")
      : t("pages.config.autostart_hint")

  const updateField = <K extends keyof CoreConfigForm>(
    key: K,
    value: CoreConfigForm[K],
  ) => {
    setForm((prev) => ({ ...prev, [key]: value }))
  }

  const updateLauncherField = <K extends keyof LauncherForm>(
    key: K,
    value: LauncherForm[K],
  ) => {
    setLauncherForm((prev) => ({ ...prev, [key]: value }))
  }

  const handleMCPServerAdd = () => {
    const nextIndex = form.mcpServers.length + 1
    const server: MCPServerForm = {
      id: `mcp-${Date.now()}-${nextIndex}`,
      name: "",
      enabled: true,
      deferredOverride: null,
      type: "stdio",
      url: "",
      command: "",
      argsText: "",
      envText: "{}",
      envFile: "",
      headersText: "{}",
    }
    updateField("mcpServers", [...form.mcpServers, server])
  }

  const handleMCPServerRemove = (id: string) => {
    updateField(
      "mcpServers",
      form.mcpServers.filter((server) => server.id !== id),
    )
  }

  const handleMCPServerFieldChange = <K extends keyof MCPServerForm>(
    id: string,
    key: K,
    value: MCPServerForm[K],
  ) => {
    updateField(
      "mcpServers",
      form.mcpServers.map((server) =>
        server.id === id ? { ...server, [key]: value } : server,
      ),
    )
  }

  const handleTurnProfileFieldChange = <K extends keyof TurnProfileForm>(
    key: K,
    value: TurnProfileForm[K],
  ) => {
    updateField("turnProfile", { ...form.turnProfile, [key]: value })
  }

  const handleReset = () => {
    setForm(baseline)
    setLauncherForm(launcherBaseline)
    setAutoStartEnabled(autoStartBaseline)
    notify.info(t("pages.config.reset_success"), { id: "config-page:info:pages.config.reset_success" })
  }

  const handleFactoryReset = async () => {
    try {
      await resetAppConfig()
      const fresh = await launcherFetch("/api/config").then((r) => r.json())
      const parsed = buildFormFromConfig(fresh)
      setForm(parsed)
      setBaseline(parsed)
      await queryClient.invalidateQueries({ queryKey: ["config"] })
      await refreshGatewayState()
      notify.success(t("pages.config.factory_reset_success"), { id: "config-page:success:pages.config.factory_reset_success" })
    } catch (err) {
      notify.error(
        err instanceof Error
          ? err.message
          : t("pages.config.factory_reset_error"), { id: "config-page:error:handleFactoryReset" }
      )
    } finally {
      setShowFactoryResetDialog(false)
    }
  }

  const handleSave = async () => {
    let configApply: Awaited<ReturnType<typeof patchAppConfig>> | undefined
    let savedCore = false
    let savedLauncher = false
    try {
      setSaving(true)
      const currentPassword = launcherForm.currentDashboardPassword.trim()
      const password = launcherForm.dashboardPassword.trim()
      const confirm = launcherForm.dashboardPasswordConfirm.trim()
      if (launcherPasswordDirty) {
        if (!currentPassword || !password) {
          throw new Error(t("pages.config.dashboard_password_required"))
        }
        if (password !== confirm) {
          throw new Error(t("pages.config.dashboard_password_mismatch"))
        }
        if (Array.from(password).length < 8) {
          throw new Error(t("pages.config.dashboard_password_min_length"))
        }
      }

      if (configDirty) {
        if (form.bypassRestrictions) {
          if (!form.securityRiskAcceptance || !form.securityAuditLogging) {
            throw new Error(
              t("pages.config.unrestricted_ack_required", {
                defaultValue:
                  "Bypass restrictions requires acknowledging risk acceptance and enabling audit logging.",
              }),
            )
          }
          if (form.securityApprovalNote.trim().length < 12) {
            throw new Error(
              t("pages.config.approval_note_too_short", {
                defaultValue:
                  "Approval note must be at least 12 characters when bypass restrictions is enabled.",
              }),
            )
          }
        }
        const workspace = form.workspace.trim()
        const dmScope = form.dmScope.trim()

        if (!workspace) {
          throw new Error("Workspace path is required.")
        }
        if (!dmScope) {
          throw new Error("Session scope is required.")
        }

        if (
          form.mcpEnabled &&
          form.mcpDiscoveryEnabled &&
          !form.mcpDiscoveryUseBM25 &&
          !form.mcpDiscoveryUseRegex
        ) {
          throw new Error(
            "MCP discovery requires at least one search method (BM25 or regex).",
          )
        }

        const maxCompletionTokens = parseIntField(form.maxCompletionTokens, "Max completion tokens", {
          min: 1,
        })
        const contextWindow = parseOptionalPositiveIntField(
          form.contextWindow,
          "Context window",
        )
        const toolFeedbackMaxArgsLength = parseIntField(
          form.toolFeedbackMaxArgsLength,
          "Tool feedback max args length",
          { min: 0 },
        )
        const summarizeMessageThreshold = parseIntField(
          form.summarizeMessageThreshold,
          "Summarize message threshold",
          { min: 1 },
        )
        const summarizeTokenPercent = parseIntField(
          form.summarizeTokenPercent,
          "Summarize token percent",
          { min: 1, max: 100 },
        )
        const turnProfile = buildTurnProfilePatch(form.turnProfile)
        const heartbeatInterval = parseFloatField(
          form.heartbeatInterval,
          "Idle decision interval",
          { min: 0.25, max: 1440 },
        )
        const evolutionMinTaskCount = parseIntField(
          form.evolutionMinTaskCount,
          "Evolution minimum task count",
          { min: 1 },
        )
        const evolutionMinSuccessRatio = parseFloatField(
          form.evolutionMinSuccessRatio,
          "Evolution minimum success ratio",
          { min: 0.01, max: 1 },
        )
        const mcpDiscoveryValidationEnabled =
          form.mcpEnabled && form.mcpDiscoveryEnabled
        const mcpDiscoveryPatch: Record<string, unknown> = {
          enabled: form.mcpDiscoveryEnabled,
          use_bm25: form.mcpDiscoveryUseBM25,
          use_regex: form.mcpDiscoveryUseRegex,
        }

        if (mcpDiscoveryValidationEnabled) {
          mcpDiscoveryPatch.ttl = parseIntField(
            form.mcpDiscoveryTTL,
            "MCP discovery ttl",
            {
              min: 1,
            },
          )
          mcpDiscoveryPatch.max_search_results = parseIntField(
            form.mcpDiscoveryMaxSearchResults,
            "MCP discovery max search results",
            { min: 1 },
          )
        }
        const execConfigPatch: Record<string, unknown> = {
          enabled: form.execEnabled,
        }

        let mcpServersPatch: Record<string, Record<string, unknown> | null> = {}
        if (form.mcpEnabled) {
          const baselineServerNames = new Set(
            baseline.mcpServers
              .map((server) => server.name.trim())
              .filter((name) => name !== ""),
          )

          const normalizedServers = form.mcpServers
            .map((server) => ({
              ...server,
              name: server.name.trim(),
              url: server.url.trim(),
              command: server.command.trim(),
              envFile: server.envFile.trim(),
            }))
            .filter((server) => server.name !== "")

          const serverNameCounts = new Map<string, number>()
          for (const server of normalizedServers) {
            serverNameCounts.set(
              server.name,
              (serverNameCounts.get(server.name) ?? 0) + 1,
            )
          }

          const duplicateNames = Array.from(serverNameCounts.entries())
            .filter(([, count]) => count > 1)
            .map(([name]) => name)
            .sort((a, b) => a.localeCompare(b))

          if (duplicateNames.length > 0) {
            throw new Error(
              `MCP server names must be unique. Duplicates: ${duplicateNames.join(", ")}.`,
            )
          }

          const currentServerNames = new Set(
            normalizedServers.map((server) => server.name),
          )

          const removedServerEntries = Array.from(baselineServerNames)
            .filter((name) => !currentServerNames.has(name))
            .map((name) => [name, null] as const)

          const baselineServersByName = new Map(
            baseline.mcpServers
              .map((server) => ({
                ...server,
                name: server.name.trim(),
              }))
              .filter((server) => server.name !== "")
              .map((server) => [server.name, server] as const),
          )

          const upsertServerEntries = normalizedServers.map((server) => {
            const deferredPatch = { deferred: server.deferredOverride }
            const baselineServer = baselineServersByName.get(server.name)
            const shouldValidateServer = server.enabled

            if (server.type !== "stdio") {
              if (shouldValidateServer && server.url === "") {
                throw new Error(`MCP server ${server.name} requires a URL.`)
              }

              if (shouldValidateServer) {
                try {
                  const parsedURL = new URL(server.url)
                  if (
                    parsedURL.protocol !== "http:" &&
                    parsedURL.protocol !== "https:"
                  ) {
                    throw new Error("invalid protocol")
                  }
                } catch {
                  throw new Error(
                    `MCP server ${server.name} requires a valid HTTP(S) URL.`,
                  )
                }
              }

              const baselineHeaders = baselineServer
                ? parseJSONObjectField(
                    baselineServer.headersText,
                    `Saved MCP server ${server.name} headers`,
                  )
                : {}

              return [
                server.name,
                {
                  ...deferredPatch,
                  enabled: server.enabled,
                  type: server.type,
                  url: server.url,
                  headers: buildStringMapMergePatch(
                    shouldValidateServer
                      ? parseJSONObjectField(
                          server.headersText,
                          `MCP server ${server.name} headers`,
                        )
                      : baselineHeaders,
                    baselineHeaders,
                  ),
                  command: null,
                  args: null,
                  env: null,
                  env_file: null,
                },
              ] as const
            }

            if (shouldValidateServer && server.command === "") {
              throw new Error(`MCP server ${server.name} requires a command.`)
            }

            const baselineEnv = baselineServer
              ? parseJSONObjectField(
                  baselineServer.envText,
                  `Saved MCP server ${server.name} env`,
                )
              : {}

            return [
              server.name,
              {
                ...deferredPatch,
                enabled: server.enabled,
                type: "stdio",
                command: server.command,
                args: parseMultilineList(server.argsText),
                env: buildStringMapMergePatch(
                  shouldValidateServer
                    ? parseJSONObjectField(
                        server.envText,
                        `MCP server ${server.name} env`,
                      )
                    : baselineEnv,
                  baselineEnv,
                ),
                env_file: server.envFile === "" ? null : server.envFile,
                url: null,
                headers: null,
              },
            ] as const
          })

          mcpServersPatch = Object.fromEntries([
            ...upsertServerEntries,
            ...removedServerEntries,
          ])
        }

        if (form.execEnabled) {
          const allowPatterns = parseMultilineList(form.customAllowPatternsText)
          const denyPatterns = parseMultilineList(form.customDenyPatternsText)
          assertValidRegexPatterns(allowPatterns, "Custom allow patterns")
          assertValidRegexPatterns(denyPatterns, "Custom deny patterns")
          execConfigPatch.allow_remote = form.allowRemote
          execConfigPatch.enable_deny_patterns = form.enableDenyPatterns
          execConfigPatch.custom_allow_patterns = allowPatterns
          // Keep the configured list when its switch is off so re-enabling it restores the rules.
          execConfigPatch.custom_deny_patterns = denyPatterns
          execConfigPatch.timeout_seconds = parseIntField(
            form.execTimeoutSeconds,
            "Exec timeout",
            { min: 0 },
          )
        }

        configApply = await patchAppConfig({
          agent: {
            pre_action_double_check: form.preActionDoubleCheck,
            security: {
              bypass_restrictions: form.bypassRestrictions,
              // Repair legacy configs such as system_access="operator" while
              // keeping ordinary settings saves in the safe sandboxed mode.
              system_access: "full",
              sandbox_mode: !form.bypassRestrictions,
              ...(form.bypassRestrictions
                ? {
                    risk_acceptance: form.securityRiskAcceptance,
                    audit_logging: form.securityAuditLogging,
                    approval_note: form.securityApprovalNote.trim(),
                  }
                : {}),
            },
          },
          agents: {
            defaults: {
              workspace,
              restrict_to_workspace: form.restrictToWorkspace,
              split_on_marker: form.splitOnMarker,
              tool_feedback: {
                enabled: form.toolFeedbackEnabled,
                max_args_length: toolFeedbackMaxArgsLength,
                separate_messages: form.toolFeedbackSeparateMessages,
              },
              max_completion_tokens: maxCompletionTokens,
              // 0 is the runtime's documented "automatic/model-derived" value.
              // Omitting this key would leave an old positive override after deep-merge.
              context_window: contextWindow ?? 0,
              summarize_message_threshold: summarizeMessageThreshold,
              summarize_token_percent: summarizeTokenPercent,
              turn_profile: turnProfile,
            },
          },
          session: {
            dm_scope: dmScope,
          },
          evolution: {
            enabled: form.evolutionEnabled,
            mode: form.evolutionMode,
            state_dir:
              form.evolutionStateDir.trim() === ""
                ? null
                : form.evolutionStateDir.trim(),
            min_task_count: evolutionMinTaskCount,
            min_success_ratio: evolutionMinSuccessRatio,
            cold_path_trigger: form.evolutionColdPathTrigger,
            cold_path_times: parseMultilineList(
              form.evolutionColdPathTimesText,
            ),
          },
          autonomy: {
            tool_policy: {
              auto_approve_all: form.autoApproveAll,
            },
          },
          tools: {
            auto_approve_all: form.autoApproveAll,
            exec: execConfigPatch,
            mcp: {
              enabled: form.mcpEnabled,
              discovery: mcpDiscoveryPatch,
              servers: mcpServersPatch,
            },
          },
          heartbeat: {
            proactive: {
              enabled: form.heartbeatEnabled,
              llm_when_idle: form.heartbeatEnabled,
              decision_interval_seconds: Math.round(heartbeatInterval),
            },
          },
        })

        savedCore = true
        setBaseline(form)
        queryClient.invalidateQueries({ queryKey: ["config"] })
      }

      let savedLauncherForm: LauncherForm | null = null
      if (launcherSettingsDirty) {
        const port = parseIntField(launcherForm.port, "Service port", {
          min: 1,
          max: 65535,
        })
        const allowedCIDRs = parseCIDRText(launcherForm.allowedCIDRsText)
        const sessionTimeoutMinutes = parseIntField(
          launcherForm.sessionTimeoutMinutes,
          "Dashboard session timeout",
          { min: 1, max: 31 * 24 * 60 },
        )
        const savedLauncherConfig = await updateLauncherConfig({
          port,
          public: launcherForm.publicAccess,
          allowed_cidrs: allowedCIDRs,
          session_timeout_minutes: sessionTimeoutMinutes,
          session_no_expiry: launcherForm.sessionNoExpiry,
        })
        const parsedLauncher: LauncherForm = {
          port: String(savedLauncherConfig.port),
          publicAccess: savedLauncherConfig.public,
          allowedCIDRsText: (savedLauncherConfig.allowed_cidrs ?? []).join(
            "\n",
          ),
          sessionTimeoutMinutes: String(
            savedLauncherConfig.session_timeout_minutes ?? 1440,
          ),
          sessionNoExpiry: savedLauncherConfig.session_no_expiry === true,
          currentDashboardPassword: "",
          dashboardPassword: "",
          dashboardPasswordConfirm: "",
        }
        savedLauncherForm = parsedLauncher
        setLauncherForm(parsedLauncher)
        setLauncherBaseline(parsedLauncher)
        savedLauncher = true
        queryClient.setQueryData(
          ["system", "launcher-config"],
          savedLauncherConfig,
        )
      }

      if (launcherPasswordDirty) {
        const result = await postLauncherDashboardPassword(
          currentPassword,
          password,
          confirm,
        )
        if (!result.ok) {
          throw new Error(result.error)
        }

        const clearedLauncherForm = savedLauncherForm ?? {
          ...launcherForm,
          currentDashboardPassword: "",
          dashboardPassword: "",
          dashboardPasswordConfirm: "",
        }
        setLauncherForm(clearedLauncherForm)
        if (savedLauncherForm) {
          setLauncherBaseline(savedLauncherForm)
        }
      }

      if (autoStartDirty) {
        if (!autoStartSupported) {
          throw new Error(t("pages.config.autostart_unsupported"))
        }
        const status = await updateAutoStartEnabled(autoStartEnabled)
        setAutoStartEnabled(status.enabled)
        setAutoStartBaseline(status.enabled)
        queryClient.setQueryData(["system", "autostart"], status)
      }

      const gateway = await refreshGatewayState({ force: true })
      showSaveSuccessOrRestartToast(
        t,
        t("pages.config.save_success"),
        t("navigation.config"),
        configApply?.gateway_restart_required ??
          gateway?.restartRequired === true,
        configApply?.runtime_apply_status,
        configApply?.runtime_apply_error,
      )
    } catch (err) {
      const baseMsg =
        err instanceof Error ? err.message : t("pages.config.save_error")
      const savedParts = [
        savedCore ? t("pages.config.core_saved_part", { defaultValue: "core settings" }) : null,
        savedLauncher ? t("pages.config.launcher_saved_part", { defaultValue: "launcher settings" }) : null,
      ].filter(Boolean)
      const finalMsg =
        savedParts.length > 0
          ? `${t("pages.config.partial_save_prefix", { defaultValue: "Saved" })} ${savedParts.join(" & ")}, ${t("pages.config.partial_save_but", { defaultValue: "but a follow-up step failed:" })} ${baseMsg}`
          : baseMsg
      notify.error(finalMsg, { id: "config-page:error:savedLauncherConfig" })
    } finally {
      setSaving(false)
    }
  }

  const factoryResetButton = (
    <AlertDialog
      open={showFactoryResetDialog}
      onOpenChange={setShowFactoryResetDialog}
    >
      <AlertDialogTrigger asChild>
        <Button variant="destructive" disabled={saving}>
          {t("pages.config.factory_reset")}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {t("pages.config.factory_reset_confirm_title")}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {t("pages.config.factory_reset_confirm_desc")}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
          <AlertDialogAction onClick={handleFactoryReset}>
            {t("pages.config.factory_reset_confirm")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )

  const actionButtons = (
    <div className="flex justify-end gap-2">
      {factoryResetButton}
      <Button
        variant="outline"
        onClick={handleReset}
        disabled={!isDirty || saving}
      >
        {t("common.reset")}
      </Button>
      <Button onClick={handleSave} disabled={!isDirty || saving}>
        <IconDeviceFloppy className="size-4" />
        {saving ? t("common.saving") : t("common.save")}
      </Button>
    </div>
  )

  return (
    <div className="flex h-full flex-col" data-miki-page="config">
      <PageHeader
        title={t("navigation.config")}
        titleExtra={
          versionInfo && (
            <Badge
              variant="secondary"
              className="hidden gap-1 font-mono text-[11px] font-normal opacity-80 sm:inline-flex"
            >
              <IconTag className="size-3 opacity-70" />
              {versionInfo.version}
            </Badge>
          )
        }
        children={
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              asChild
              className="max-sm:size-8 max-sm:gap-0 max-sm:rounded-full max-sm:px-0"
              aria-label={t("pages.config.plugin_center", { defaultValue: "Plugin Center" })}
              title={t("pages.config.plugin_center", { defaultValue: "Plugin Center" })}
            >
              <Link to="/plugins" search={{ section: "catalog" }}>
                <IconPuzzle className="size-4" />
                <span className="max-sm:hidden">
                  {t("pages.config.plugin_center", { defaultValue: "Plugin Center" })}
                </span>
              </Link>
            </Button>
            <Button
            variant="outline"
            size="sm"
            asChild
            className="max-sm:size-8 max-sm:gap-0 max-sm:rounded-full max-sm:px-0"
            aria-label={t("pages.config.open_raw")}
            title={t("pages.config.open_raw")}
          >
            <Link to="/config" search={{ view: "raw" }}>
              <IconCode className="size-4" />
              <span className="max-sm:hidden">
                {t("pages.config.open_raw")}
              </span>
            </Link>
            </Button>
          </div>
        }
      />
      <div className="flex-1 overflow-auto p-3 lg:p-6" data-miki-page-body="true">
        <div className="mx-auto w-full max-w-5xl space-y-6">
          {isLoading ? (
            <div className="text-muted-foreground py-6 text-sm">
              {t("labels.loading")}
            </div>
          ) : error ? (
            <div className="space-y-4">
              <div className="text-destructive py-6 text-sm">
                {t("pages.config.load_error")}
              </div>
              <div className="flex justify-end">{factoryResetButton}</div>
            </div>
          ) : (
            <div className="space-y-6">
              <LauncherSection
                launcherForm={launcherForm}
                onFieldChange={updateLauncherField}
                disabled={saving || isLauncherLoading}
              />

              <AgentDefaultsSection
                form={form}
                onFieldChange={updateField}
                onTurnProfileFieldChange={handleTurnProfileFieldChange}
              />

              <RuntimeSection form={form} onFieldChange={updateField} />

              <EvolutionSection form={form} onFieldChange={updateField} />

              <MCPSection
                form={form}
                onFieldChange={updateField}
                onAddServer={handleMCPServerAdd}
                onRemoveServer={handleMCPServerRemove}
                onServerFieldChange={handleMCPServerFieldChange}
              />

              <ExecSection form={form} onFieldChange={updateField} />

              <CronSection />

              <DevicesSection
                autoStartEnabled={autoStartEnabled}
                autoStartHint={autoStartHint}
                autoStartDisabled={
                  isAutoStartLoading ||
                  Boolean(autoStartError) ||
                  !autoStartSupported ||
                  saving
                }
                onAutoStartChange={setAutoStartEnabled}
              />

              {!isDirty && actionButtons}
            </div>
          )}
        </div>
      </div>
      {isDirty && (
        <div className="border-[var(--topbar-border)] bg-[var(--topbar-bg)] text-[var(--topbar-text)] shrink-0 border-t px-3 py-3 shadow-[0_-12px_30px_rgba(15,23,42,0.10)] backdrop-blur-md lg:px-6">
          <div className="mx-auto flex w-full max-w-5xl flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex-1">
              <ConfigChangeNotice
                kind="save"
                title={t("common.saveChangesTitle")}
                />
            </div>
            {actionButtons}
          </div>
        </div>
      )}
    </div>
  )
}
