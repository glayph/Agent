import {
  IconAdjustmentsHorizontal,
  IconArrowUp,
  IconAtom,
  IconFileMusic,
  IconLoader2,
  IconMicrophone,
  IconPhotoPlus,
  IconPlayerStop,
  IconPlus,
} from "@tabler/icons-react"
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  useId,
  useMemo,
  useRef,
} from "react"
import { useTranslation } from "react-i18next"
import TextareaAutosize from "react-textarea-autosize"

import type { ModelInfo } from "@/api/models"
import { AttachmentCard } from "@/features/chat/components/attachment-card"
import { ContextUsageRing } from "@/features/chat/components/context-usage-ring"
import { cn } from "@/lib/utils"
import { Button } from "@/shared/ui/button"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/shared/ui/tooltip"
import type { ChatAttachment, ContextUsage } from "@/store/chat"
import { CHAT_INPUT_LIMITS } from "@miki/config"

export type ChatInputDisabledReason =
  | "gatewayUnknown"
  | "gatewayStarting"
  | "gatewayRestarting"
  | "gatewayStopping"
  | "gatewayStopped"
  | "gatewayError"
  | "websocketConnecting"
  | "websocketDisconnected"
  | "websocketError"
  | "noDefaultModel"

const gatewayInputBlockers = new Set<ChatInputDisabledReason>([
  "gatewayUnknown",
  "gatewayStarting",
  "gatewayRestarting",
  "gatewayStopping",
  "gatewayStopped",
  "gatewayError",
])

/** A connection outage blocks delivery, not drafting. */
export function canEditChatInput(
  reason: ChatInputDisabledReason | null,
): boolean {
  return reason === null || !gatewayInputBlockers.has(reason)
}

const disabledShortFallback: Record<ChatInputDisabledReason, string> = {
  gatewayUnknown: "Checking gateway status…",
  gatewayStarting: "Gateway is starting…",
  gatewayRestarting: "Gateway is restarting…",
  gatewayStopping: "Gateway is stopping…",
  gatewayStopped: "Start gateway to chat",
  gatewayError: "Gateway needs attention",
  websocketConnecting: "Connecting to chat…",
  websocketDisconnected: "Reconnect to chat",
  websocketError: "Connection failed",
  noDefaultModel: "Configure a model to start chatting",
}

export interface ChatComposerModelConfig {
  defaultModelName: string
  defaultModelIndex: string
  apiKeyModels: ModelInfo[]
  oauthModels: ModelInfo[]
  localModels: ModelInfo[]
  unavailableModels?: ModelInfo[]
  onValueChange: (modelIndex: number) => void
  disabled?: boolean
}

export interface ChatComposerProps {
  input: string
  attachments: ChatAttachment[]
  onInputChange: (value: string) => void
  onAddImages: () => void
  onAddAudio?: () => void
  onStartVoice?: () => void
  onStopVoice?: () => void
  voiceState?: "idle" | "recording" | "transcribing"
  audioSupported?: boolean
  voiceElapsedMs?: number
  onModeClick?: () => void
  onRemoveAttachment: (index: number) => void
  onSend: () => void
  onStop?: () => void
  showCloudFallbackConsent?: boolean
  allowCloudFallbackForRun?: boolean
  onAllowCloudFallbackForRunChange?: (value: boolean) => void
  isWorking?: boolean
  isEditing?: boolean
  onCancelEdit?: () => void
  onContextDetail?: () => void
  modeLabel?: string
  inputDisabledReason: ChatInputDisabledReason | null
  canSend: boolean
  contextUsage?: ContextUsage
  modelConfig?: ChatComposerModelConfig | null
  extraControls?: ReactNode
}

const MICRO_INTERACTION_CLASS =
  "transition-all duration-200 ease-out active:scale-95"

function ComposerActionsMenu({
  attachEnabled,
  onAddImages,
  onAddAudio,
  onModeClick,
  modeLabel,
  showCloudFallbackConsent,
  allowCloudFallbackForRun,
  onAllowCloudFallbackForRunChange,
  cloudFallbackLabel,
  isWorking,
  attachLabel,
  audioLabel,
  menuLabel,
  modelConfig,
  extraControls,
}: {
  attachEnabled: boolean
  onAddImages: () => void
  onAddAudio?: () => void
  onModeClick?: () => void
  modeLabel?: string
  showCloudFallbackConsent?: boolean
  allowCloudFallbackForRun?: boolean
  onAllowCloudFallbackForRunChange?: (value: boolean) => void
  cloudFallbackLabel?: string
  isWorking?: boolean
  attachLabel: string
  audioLabel: string
  menuLabel: string
  modelConfig?: ChatComposerModelConfig | null
  extraControls?: ReactNode
}) {
  const { t } = useTranslation()

  const labelForModel = useMemo(() => {
    if (!modelConfig) return (_model: ModelInfo) => ""
    const allModels = [
      ...modelConfig.apiKeyModels,
      ...modelConfig.oauthModels,
      ...modelConfig.localModels,
      ...(modelConfig.unavailableModels ?? []),
    ]
    const nameCounts = new Map<string, number>()
    for (const model of allModels) {
      nameCounts.set(model.model_name, (nameCounts.get(model.model_name) ?? 0) + 1)
    }
    return (model: ModelInfo) => {
      if ((nameCounts.get(model.model_name) ?? 0) < 2) return model.model_name
      const provider = model.provider || model.auth_method || "custom"
      let endpoint = ""
      try {
        endpoint = model.api_base ? new URL(model.api_base).host : ""
      } catch {
        /* endpoint label is optional */
      }
      return `${model.model_name} — ${provider}${endpoint ? ` · ${endpoint}` : ""}`
    }
  }, [modelConfig])

  const unavailableModels = modelConfig?.unavailableModels ?? []
  const hasAnyModelGroups = Boolean(
    modelConfig &&
      (modelConfig.apiKeyModels.length > 0 ||
        modelConfig.oauthModels.length > 0 ||
        modelConfig.localModels.length > 0 ||
        unavailableModels.length > 0),
  )

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className={cn(
            "size-9 shrink-0 rounded-full bg-[var(--topbar-control-bg)]/80 text-[var(--topbar-icon)] hover:bg-[var(--topbar-icon-hover-bg)] hover:text-[var(--topbar-icon-hover-text)]",
            MICRO_INTERACTION_CLASS,
          )}
          aria-label={menuLabel}
          title={menuLabel}
        >
          <IconPlus className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        side="top"
        sideOffset={10}
        className="w-64 rounded-2xl border border-[var(--topbar-border)] bg-[var(--topbar-bg)] p-1.5 text-[var(--topbar-text)] shadow-xl backdrop-blur-xl"
      >
        {modelConfig && (
          <>
            <DropdownMenuSub>
              <DropdownMenuSubTrigger
                disabled={modelConfig.disabled || !hasAnyModelGroups}
                className="h-8 rounded-lg px-2 py-1.5 text-xs"
              >
                <IconAtom className="size-3.5 shrink-0" />
                <span className="truncate font-medium">
                  {t("chat.modelLabel", { defaultValue: "Model" })}
                </span>
                <span className="text-muted-foreground ml-auto max-w-28 truncate text-[11px]">
                  {modelConfig.defaultModelName || t("chat.noModel")}
                </span>
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent
                sideOffset={8}
                className="max-h-72 w-64 overflow-y-auto rounded-2xl border border-[var(--topbar-border)] bg-[var(--topbar-bg)] p-1.5 text-[var(--topbar-text)] shadow-xl backdrop-blur-md"
              >
                <DropdownMenuRadioGroup
                  value={modelConfig.defaultModelIndex}
                  onValueChange={(value) => modelConfig.onValueChange(Number(value))}
                >
                  {modelConfig.apiKeyModels.length > 0 && (
                    <DropdownMenuGroup>
                      <DropdownMenuLabel className="px-2 py-1 font-mono text-[10px] tracking-wider uppercase">
                        {t("chat.modelGroup.apikey")}
                      </DropdownMenuLabel>
                      {modelConfig.apiKeyModels.map((model) => (
                        <DropdownMenuRadioItem
                          key={model.index}
                          value={String(model.index)}
                          className="h-8 rounded-lg py-1.5 pr-7 pl-2 text-xs"
                        >
                          <span className="truncate">{labelForModel(model)}</span>
                        </DropdownMenuRadioItem>
                      ))}
                    </DropdownMenuGroup>
                  )}

                  {modelConfig.apiKeyModels.length > 0 &&
                    (modelConfig.oauthModels.length > 0 ||
                      modelConfig.localModels.length > 0) && (
                      <DropdownMenuSeparator className="my-1 bg-[var(--topbar-border)]" />
                    )}

                  {modelConfig.oauthModels.length > 0 && (
                    <DropdownMenuGroup>
                      <DropdownMenuLabel className="px-2 py-1 font-mono text-[10px] tracking-wider uppercase">
                        {t("chat.modelGroup.oauth")}
                      </DropdownMenuLabel>
                      {modelConfig.oauthModels.map((model) => (
                        <DropdownMenuRadioItem
                          key={model.index}
                          value={String(model.index)}
                          className="h-8 rounded-lg py-1.5 pr-7 pl-2 text-xs"
                        >
                          <span className="truncate">{labelForModel(model)}</span>
                        </DropdownMenuRadioItem>
                      ))}
                    </DropdownMenuGroup>
                  )}

                  {modelConfig.oauthModels.length > 0 &&
                    modelConfig.localModels.length > 0 && (
                      <DropdownMenuSeparator className="my-1 bg-[var(--topbar-border)]" />
                    )}

                  {modelConfig.localModels.length > 0 && (
                    <DropdownMenuGroup>
                      <DropdownMenuLabel className="px-2 py-1 font-mono text-[10px] tracking-wider uppercase">
                        {t("chat.modelGroup.local")}
                      </DropdownMenuLabel>
                      {modelConfig.localModels.map((model) => (
                        <DropdownMenuRadioItem
                          key={model.index}
                          value={String(model.index)}
                          className="h-8 rounded-lg py-1.5 pr-7 pl-2 text-xs"
                        >
                          <span className="truncate">{labelForModel(model)}</span>
                        </DropdownMenuRadioItem>
                      ))}
                    </DropdownMenuGroup>
                  )}

                  {unavailableModels.length > 0 && (
                    <>
                      {(modelConfig.apiKeyModels.length > 0 ||
                        modelConfig.oauthModels.length > 0 ||
                        modelConfig.localModels.length > 0) && (
                        <DropdownMenuSeparator className="my-1 bg-[var(--topbar-border)]" />
                      )}
                      <DropdownMenuGroup>
                        <DropdownMenuLabel className="px-2 py-1 font-mono text-[10px] tracking-wider uppercase">
                          {t("chat.modelGroup.unavailable", {
                            defaultValue: "Needs attention",
                          })}
                        </DropdownMenuLabel>
                        {unavailableModels.map((model) => (
                          <DropdownMenuRadioItem
                            key={model.index}
                            value={String(model.index)}
                            disabled
                            title={model.status_reason}
                            className="h-8 rounded-lg py-1.5 pr-7 pl-2 text-xs"
                          >
                            <span className="truncate">{labelForModel(model)}</span>
                          </DropdownMenuRadioItem>
                        ))}
                      </DropdownMenuGroup>
                    </>
                  )}
                </DropdownMenuRadioGroup>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            <DropdownMenuSeparator className="my-1 bg-[var(--topbar-border)]" />
          </>
        )}

        <DropdownMenuItem
          disabled={!attachEnabled}
          onSelect={onAddImages}
          className="h-8 rounded-lg px-2 py-1.5 text-xs"
        >
          <IconPhotoPlus className="size-3.5" />
          <span className="truncate">{attachLabel}</span>
        </DropdownMenuItem>

        {onAddAudio && (
          <DropdownMenuItem
            disabled={!attachEnabled}
            onSelect={onAddAudio}
            className="h-8 rounded-lg px-2 py-1.5 text-xs"
          >
            <IconFileMusic className="size-3.5" />
            <span className="truncate">{audioLabel}</span>
          </DropdownMenuItem>
        )}

        {onModeClick && (
          <DropdownMenuItem
            onSelect={onModeClick}
            className="h-8 rounded-lg px-2 py-1.5 text-xs"
          >
            <IconAdjustmentsHorizontal className="size-3.5" />
            <span className="truncate">{modeLabel || "Mode"}</span>
          </DropdownMenuItem>
        )}

        {showCloudFallbackConsent && onAllowCloudFallbackForRunChange && (
          <>
            <DropdownMenuSeparator className="my-1 bg-[var(--topbar-border)]" />
            <DropdownMenuCheckboxItem
              checked={allowCloudFallbackForRun}
              disabled={isWorking}
              onCheckedChange={(checked) =>
                onAllowCloudFallbackForRunChange(Boolean(checked))
              }
              className="h-8 rounded-lg py-1.5 pr-7 pl-2 text-xs"
            >
              <span className="truncate">
                {cloudFallbackLabel || "Allow cloud fallback"}
              </span>
            </DropdownMenuCheckboxItem>
          </>
        )}

        {extraControls ? (
          <>
            <DropdownMenuSeparator className="my-1 bg-[var(--topbar-border)]" />
            <div className="px-1 py-0.5">{extraControls}</div>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function ChatComposer({
  input,
  attachments,
  onInputChange,
  onAddImages,
  onAddAudio,
  onStartVoice,
  onStopVoice,
  voiceState,
  audioSupported = false,
  voiceElapsedMs = 0,
  onModeClick,
  onRemoveAttachment,
  onSend,
  onStop,
  showCloudFallbackConsent = true,
  allowCloudFallbackForRun = false,
  onAllowCloudFallbackForRunChange,
  isWorking = false,
  isEditing = false,
  onCancelEdit,
  onContextDetail,
  modeLabel,
  inputDisabledReason,
  canSend,
  contextUsage,
  modelConfig,
  extraControls,
}: ChatComposerProps) {
  const { t } = useTranslation()
  const canUseChatActions = inputDisabledReason === null
  const canEditInput = canEditChatInput(inputDisabledReason)
  const resolvedVoiceState = voiceState ?? "idle"
  const isRecording = resolvedVoiceState === "recording"
  const isTranscribing = resolvedVoiceState === "transcribing"
  const hasMessageInput = input.trim().length > 0 || attachments.length > 0

  // Single dynamic action slot: Stop (while working & empty) -> Voice (when empty) -> Send (when text/attachments exist).
  const showStopAction =
    isWorking &&
    !hasMessageInput &&
    Boolean(onStop) &&
    resolvedVoiceState === "idle"
  const showVoiceAction = !showStopAction && !hasMessageInput

  const composingRef = useRef(false)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const sendHintId = useId()
  const textareaId = useId()
  const disabledMessageId = useId()

  const disabledMessage =
    inputDisabledReason === null
      ? null
      : t(`chat.disabledPlaceholder.${inputDisabledReason}`)
  const disabledShortMessage =
    inputDisabledReason === null
      ? null
      : t(`chat.disabledShort.${inputDisabledReason}`, {
          defaultValue: disabledShortFallback[inputDisabledReason],
        })
  const placeholder = isWorking
    ? t("chat.placeholderWorking", {
        defaultValue: "Message Miki while it works",
      })
    : t("chat.placeholderCompact", { defaultValue: "Ask anything…" })
  const resolvedModeLabel =
    modeLabel ?? t("chat.modeAction", { defaultValue: "Mode" })
  const actionsMenuLabel = t("chat.actionsMenu", {
    defaultValue: "Composer actions",
  })
  const textareaDescription = canEditInput ? sendHintId : disabledMessageId
  const voiceLabel = isTranscribing
    ? t("chat.transcribingVoice", { defaultValue: "Transcribing…" })
    : isRecording
      ? t("chat.stopVoice", { defaultValue: "Stop recording" })
      : !audioSupported
        ? t("chat.voiceModelUnsupported", { defaultValue: "Voice input is not supported by the selected model" })
        : t("chat.startVoice", { defaultValue: "Record voice message" })
  const stopLabel = t("chat.stopGenerating", { defaultValue: "Stop generating" })
  const actionLabel = showStopAction
    ? stopLabel
    : showVoiceAction
      ? voiceLabel
      : t("chat.sendMessage")
  const actionDisabled = showStopAction
    ? false
    : showVoiceAction
      ? !canUseChatActions || isTranscribing || !onStartVoice
        || !audioSupported
      : !canSend
  const onAction = showStopAction
    ? onStop
    : showVoiceAction
      ? isRecording
        ? onStopVoice
        : onStartVoice
      : onSend

  const handleKeyDown = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    const nativeEvent = e.nativeEvent as Event & {
      isComposing?: boolean
      keyCode?: number
    }
    if (
      composingRef.current ||
      nativeEvent.isComposing ||
      nativeEvent.keyCode === 229
    ) {
      return
    }
    if (e.key === "Enter" && !e.shiftKey && canSend) {
      e.preventDefault()
      onSend()
    }
  }

  return (
    <div className="pointer-events-none relative z-10 shrink-0 bg-transparent px-0 pt-1 pb-[calc(0.5rem+env(safe-area-inset-bottom))] sm:px-2 sm:pt-2 sm:pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
      <div
        className={cn(
          "chat-composer-surface pointer-events-auto relative mx-auto flex w-full max-w-[44rem] flex-col overflow-hidden rounded-[1.25rem] border border-[var(--topbar-border)] bg-transparent text-[var(--topbar-text)] transition-[border-color,box-shadow,transform] duration-200 ease-out hover:border-[var(--topbar-input-border)] hover:shadow-md focus-within:border-[var(--topbar-input-border)] focus-within:shadow-md sm:rounded-[1.75rem]",
        )}
      >
        {isEditing && onCancelEdit ? (
          <div className="text-muted-foreground flex items-center justify-between gap-2 border-b border-[var(--topbar-border)] px-3.5 py-1 text-[12px] leading-5">
            <span className="min-w-0 truncate">
              {t("chat.editingMessage", {
                defaultValue: "Editing message — send to apply changes",
              })}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-6 shrink-0 rounded-full px-2 text-[11px]"
              onClick={onCancelEdit}
            >
              {t("common.cancel")}
            </Button>
          </div>
        ) : null}

        {attachments.length > 0 && (
          <div className="flex max-w-full flex-col gap-2 border-b border-[var(--topbar-border)] px-3.5 py-2.5 sm:flex-row sm:flex-wrap">
            {attachments.map((attachment, index) => (
              <AttachmentCard
                key={`${attachment.url}-${index}`}
                attachment={attachment}
                removeLabel={t("chat.removeImage")}
                onRemove={() => onRemoveAttachment(index)}
              />
            ))}
          </div>
        )}

        <div
          data-chat-composer-controls="true"
          data-chat-composer-toolbar="true"
          className="flex min-h-[3rem] items-end gap-1.5 px-2 py-1.5 sm:min-h-[3.25rem] sm:gap-2 sm:px-2.5 sm:py-2"
        >
          <ComposerActionsMenu
            attachEnabled={canUseChatActions}
            onAddImages={onAddImages}
            onAddAudio={onAddAudio}
            onModeClick={onModeClick}
            modeLabel={resolvedModeLabel}
            showCloudFallbackConsent={showCloudFallbackConsent}
            allowCloudFallbackForRun={allowCloudFallbackForRun}
            onAllowCloudFallbackForRunChange={onAllowCloudFallbackForRunChange}
            cloudFallbackLabel={t("chat.cloudFallbackConsent", {
              defaultValue: "Allow cloud fallback",
            })}
            isWorking={isWorking}
            attachLabel={t("chat.attachImage")}
            audioLabel={t("chat.attachAudio", {
              defaultValue: "Upload audio",
            })}
            menuLabel={actionsMenuLabel}
            modelConfig={modelConfig}
            extraControls={extraControls}
          />

          <div className="flex min-w-0 flex-1 items-center self-center">
            {canEditInput ? (
              <TextareaAutosize
                ref={textareaRef}
                id={textareaId}
                name="message"
                maxLength={CHAT_INPUT_LIMITS.textCharacters}
                value={input}
                onChange={(e) => onInputChange(e.target.value)}
                onCompositionStart={() => {
                  composingRef.current = true
                }}
                onCompositionEnd={() => {
                  composingRef.current = false
                }}
                onKeyDown={handleKeyDown}
                placeholder={placeholder}
                disabled={!canEditInput}
                aria-label={t("chat.messageInput", { defaultValue: "Message" })}
                aria-describedby={textareaDescription}
                autoComplete="off"
                data-chat-composer-input="true"
                className="max-h-[var(--chat-composer-text-max-height)] min-h-9 w-full min-w-0 resize-none border-0 bg-transparent! px-1.5 py-2 text-sm leading-5 text-[var(--topbar-text)] shadow-none placeholder:text-[var(--topbar-icon)]/75 focus-visible:ring-0 focus-visible:outline-none"
                minRows={1}
                maxRows={6}
              />
            ) : (
              <div
                role="textbox"
                aria-disabled="true"
                aria-label={t("chat.messageInput", { defaultValue: "Message" })}
                aria-describedby={disabledMessageId}
                className="flex min-h-8 min-w-0 flex-1 items-center px-1 py-1 text-sm leading-5 text-[var(--topbar-icon)]"
              >
                <span className="truncate">
                  {disabledShortMessage || disabledMessage || placeholder}
                </span>
              </div>
            )}
          </div>

          <span id={sendHintId} className="sr-only">
            {t("chat.sendHint")}
          </span>

          <div className="flex shrink-0 items-center gap-1">
            {showVoiceAction && isRecording && (
              <span
                className="text-destructive flex items-center gap-1.5 pr-1 text-[11px] font-medium tabular-nums"
                aria-live="polite"
              >
                <span
                  aria-hidden
                  className="bg-destructive size-1.5 rounded-full motion-safe:animate-pulse"
                />
                {t("chat.voiceRecording", {
                  defaultValue: "{{seconds}}s",
                  seconds: Math.max(0, Math.floor(voiceElapsedMs / 1000)),
                })}
              </span>
            )}

            {contextUsage && (
              <ContextUsageRing
                usage={contextUsage}
                onDetailClick={onContextDetail}
              />
            )}

            <Tooltip delayDuration={700}>
              <TooltipTrigger asChild>
                <span className="inline-flex">
                <Button
                  type="button"
                  size="icon"
                  variant={
                    showStopAction || (showVoiceAction && isRecording)
                      ? "destructive"
                      : "ghost"
                  }
                  className={cn(
                    "size-9 shrink-0 rounded-full",
                    MICRO_INTERACTION_CLASS,
                    actionDisabled && !isTranscribing
                      ? "bg-muted/50 text-muted-foreground/45"
                      : showStopAction || (showVoiceAction && isRecording)
                        ? ""
                        : showVoiceAction
                          ? "bg-[var(--topbar-control-bg)] text-[var(--topbar-text)] hover:bg-[var(--topbar-active-bg)] hover:text-[var(--topbar-active-text)]"
                          : "bg-[var(--topbar-active-bg)] text-[var(--topbar-active-text)] shadow-xs hover:opacity-90",
                  )}
                  data-composer-action={
                    showStopAction
                      ? "stop"
                      : showVoiceAction
                        ? "voice"
                        : actionDisabled
                          ? "send-disabled"
                          : "send"
                  }
                  onClick={onAction}
                  disabled={actionDisabled}
                  aria-label={actionLabel}
                  aria-describedby={sendHintId}
                >
                  <span
                    key={
                      showStopAction
                        ? "stop"
                        : showVoiceAction
                          ? resolvedVoiceState
                          : "send"
                    }
                    className="inline-flex items-center justify-center motion-safe:animate-[composer-icon-in_160ms_cubic-bezier(0.16,1,0.3,1)]"
                  >
                    {showStopAction ? (
                      <IconPlayerStop className="size-4" />
                    ) : showVoiceAction ? (
                      isTranscribing ? (
                        <IconLoader2 className="size-4 animate-spin" />
                      ) : isRecording ? (
                        <IconPlayerStop className="size-4" />
                      ) : (
                        <IconMicrophone className="size-4" />
                      )
                    ) : (
                      <IconArrowUp className="size-4" />
                    )}
                  </span>
                </Button>
                </span>
              </TooltipTrigger>
              <TooltipContent
                className="bg-muted text-foreground border-transparent text-center whitespace-pre-line shadow-none"
                arrowClassName="bg-muted fill-muted"
              >
                {showStopAction
                  ? stopLabel
                  : showVoiceAction
                    ? voiceLabel
                    : t("chat.sendHint")}
              </TooltipContent>
            </Tooltip>
          </div>
        </div>
      </div>
    </div>
  )
}
