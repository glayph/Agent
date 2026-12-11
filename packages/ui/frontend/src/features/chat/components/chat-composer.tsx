import {
  IconAdjustmentsHorizontal,
  IconArrowUp,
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
  useRef,
} from "react"
import { useTranslation } from "react-i18next"
import TextareaAutosize from "react-textarea-autosize"

import { AttachmentCard } from "@/features/chat/components/attachment-card"
import { ContextUsageRing } from "@/features/chat/components/context-usage-ring"
import { cn } from "@/lib/utils"
import { Button } from "@/shared/ui/button"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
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

export interface ChatComposerProps {
  input: string
  attachments: ChatAttachment[]
  onInputChange: (value: string) => void
  onAddImages: () => void
  onAddAudio?: () => void
  onStartVoice?: () => void
  onStopVoice?: () => void
  voiceState?: "idle" | "recording" | "transcribing"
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
  extraControls?: ReactNode
}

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
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-9 shrink-0 rounded-full text-muted-foreground transition-colors duration-150 hover:bg-muted hover:text-foreground active:scale-[0.96]"
          aria-label={menuLabel}
          title={menuLabel}
        >
          <IconPlus className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="top" className="w-52">
        {onModeClick && (
          <DropdownMenuItem onSelect={onModeClick}>
            <IconAdjustmentsHorizontal className="size-4" />
            <span className="truncate">{modeLabel || "Mode"}</span>
          </DropdownMenuItem>
        )}
        <DropdownMenuItem disabled={!attachEnabled} onSelect={onAddImages}>
          <IconPhotoPlus className="size-4" />
          <span>{attachLabel}</span>
        </DropdownMenuItem>
        {onAddAudio && (
          <DropdownMenuItem disabled={!attachEnabled} onSelect={onAddAudio}>
            <IconFileMusic className="size-4" />
            <span>{audioLabel}</span>
          </DropdownMenuItem>
        )}
        {showCloudFallbackConsent && onAllowCloudFallbackForRunChange && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuCheckboxItem
              checked={allowCloudFallbackForRun}
              disabled={isWorking}
              onCheckedChange={(checked) =>
                onAllowCloudFallbackForRunChange(Boolean(checked))
              }
            >
              <span>{cloudFallbackLabel || "Allow cloud fallback"}</span>
            </DropdownMenuCheckboxItem>
          </>
        )}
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
  extraControls,
}: ChatComposerProps) {
  const { t } = useTranslation()
  const canUseChatActions = inputDisabledReason === null
  const canEditInput = canEditChatInput(inputDisabledReason)
  const resolvedVoiceState = voiceState ?? "idle"
  const isRecording = resolvedVoiceState === "recording"
  const isTranscribing = resolvedVoiceState === "transcribing"
  const hasMessageInput = input.trim().length > 0 || attachments.length > 0
  // The mic takes the send button's place only while there is nothing to send.
  const showStopAction =
    isWorking && !hasMessageInput && Boolean(onStop) && resolvedVoiceState === "idle"
  const showVoiceAction =
    !showStopAction && canUseChatActions && !hasMessageInput && Boolean(onStartVoice)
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
    : t("chat.placeholderCompact", { defaultValue: "Ask anything" })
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
      ? isTranscribing || !onStartVoice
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
    <div className="pointer-events-none relative z-10 shrink-0 bg-transparent px-[var(--chat-inline-padding)] pt-3 pb-[calc(1rem+env(safe-area-inset-bottom))]">
      <div
        className={cn(
          "chat-composer-surface pointer-events-auto relative mx-auto flex max-w-[var(--chat-content-width)] flex-col overflow-hidden rounded-[1.75rem] border transition-[border-color,box-shadow] duration-200 focus-within:ring-2 focus-within:ring-primary/10",
        )}
      >
        {isEditing && onCancelEdit ? (
          <div className="bg-muted/60 text-muted-foreground flex items-center justify-between gap-2 border-b px-3 py-1.5 text-[12.5px] leading-5">
            <span className="min-w-0 truncate">
              {t("chat.editingMessage", {
                defaultValue: "Editing message — send to apply changes",
              })}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 shrink-0 rounded-lg px-2 text-[12px]"
              onClick={onCancelEdit}
            >
              {t("common.cancel")}
            </Button>
          </div>
        ) : null}

        {attachments.length > 0 && (
          <div className="flex max-w-full flex-col gap-2 border-b border-border/40 px-4 py-3 sm:flex-row sm:flex-wrap">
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

        <div data-chat-composer-controls="true" className="flex flex-col">
          <div className="flex min-w-0 items-center px-2 pt-2 sm:px-3 sm:pt-2.5">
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
                className="text-foreground placeholder:text-muted-foreground/60 max-h-[var(--chat-composer-text-max-height)] min-h-[2.75rem] w-full min-w-0 resize-none border-0 bg-transparent px-2 py-1.5 text-base leading-6 sm:text-[15px] shadow-none focus-visible:ring-0 focus-visible:outline-none dark:bg-transparent"
                minRows={1}
                maxRows={8}
              />
            ) : (
              <div
                role="textbox"
                aria-disabled="true"
                aria-label={t("chat.messageInput", { defaultValue: "Message" })}
                aria-describedby={disabledMessageId}
                className="text-muted-foreground flex min-h-[2.75rem] min-w-0 items-center px-2 py-1.5 text-[15px] leading-6"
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


          <div
            data-chat-composer-toolbar="true"
            className="flex items-center justify-between gap-2 px-2 pt-1 pb-2 sm:px-3 sm:pb-2.5"
          >
            <div className="flex min-w-0 items-center gap-1">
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
          />

              {extraControls}
            </div>

            {canEditInput && (
              <span
                aria-hidden="true"
                className="text-muted-foreground/55 hidden min-w-0 flex-1 truncate px-2 text-center text-[11px] leading-4 lg:block"
              >
                {t("chat.composerHint", {
                  defaultValue: "Enter to send · Shift + Enter for a new line",
                })}
              </span>
            )}

          <div className="flex shrink-0 items-center gap-1.5">
                        {showVoiceAction && isRecording && (
              <span
                className="text-destructive flex items-center gap-1.5 pr-1 text-xs tabular-nums"
                aria-live="polite"
              >
                <span
                  aria-hidden
                  className="bg-destructive size-1.5 rounded-full motion-safe:animate-pulse"
                />
                {t("chat.voiceRecording", {
                  defaultValue: "Recording {{seconds}}s",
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
                <span tabIndex={actionDisabled ? 0 : undefined}>
                  <Button
                    type="button"
                    size="icon"
                    variant={
                      showStopAction || (showVoiceAction && isRecording) ? "destructive" : "ghost"
                    }
                    className={cn(
                      "size-9 shrink-0 rounded-full transition-[background-color,color,transform,opacity] duration-150 active:scale-[0.94]",
                      actionDisabled && !isTranscribing
                        ? "bg-muted/65 text-muted-foreground/45"
                        : showStopAction
                          ? ""
                          : showVoiceAction && !isRecording
                            ? "bg-muted text-foreground hover:bg-primary/10 hover:text-primary"
                            : !showVoiceAction
                              ? "bg-primary text-primary-foreground shadow-sm hover:bg-primary/90"
                              : "",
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
                  </Button>
                </span>
              </TooltipTrigger>
              <TooltipContent
                className="bg-muted text-foreground border-transparent text-center whitespace-pre-line shadow-none"
                arrowClassName="bg-muted fill-muted"
              >
                {showStopAction ? stopLabel : showVoiceAction ? voiceLabel : t("chat.sendHint")}
              </TooltipContent>
            </Tooltip>
          </div>
          </div>
        </div>
      </div>
    </div>
  )
}
