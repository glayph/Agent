import {
  IconAlertCircle,
  IconBrain,
  IconChevronDown,
  IconClock,
  IconGauge,
  IconKey,
  IconRefresh,
  IconTool,
} from "@tabler/icons-react"
import { Suspense, lazy, memo, useMemo, useState } from "react"
import { useTranslation } from "react-i18next"
import { visibleAssistantContent } from "@/features/chat/components/assistant-message-content"
import {
  AttachmentCard,
  MediaPlayerAttachment,
} from "@/features/chat/components/attachment-card"
import { isPlayableAttachment } from "@/features/chat/components/attachment-kind"
import { LinkPreviewCards } from "@/features/chat/components/link-preview-cards"
import { MessageActionBar } from "@/features/chat/components/message-action-bar"
import { useMessageActionLabels } from "@/features/chat/components/use-message-action-labels"
import { MessageCodeBlock } from "@/features/chat/components/message-code-block"
import { formatMessageTime } from "@/hooks/use-miki-chat"
import { ToolStatusMark } from "@/features/chat/components/tool-status-mark"
import {
  formatToolDuration,
  summarizeToolCalls,
} from "@/features/chat/tool-calls"
import { cn } from "@/lib/utils"
import { Button } from "@/shared/ui/button"
import {
  type AssistantMessageKind,
  type ChatAttachment,
  type ChatToolCall,
} from "@/store/chat"

const MarkdownRenderer = lazy(() => import("./markdown-renderer"))

interface AssistantMessageProps {
  id: string
  content: string
  isStreaming?: boolean
  selected?: boolean
  subtleActions?: boolean
  onSelect?: () => void
  attachments?: ChatAttachment[]
  kind?: AssistantMessageKind
  modelName?: string
  toolCalls?: ChatToolCall[]
  messageStrategy?: "single" | "chunked" | "streaming" | "progressive"
  messageSequence?: number
  messageTotal?: number
  timestamp?: string | number
  canRetry?: boolean
  onEdit?: () => void
  onDelete?: () => void
  onFork?: () => void
  onRetry?: () => void
  onInspect?: () => void
}

const EMPTY_ATTACHMENTS: ChatAttachment[] = []
const EMPTY_TOOL_CALLS: ChatToolCall[] = []
function isRateLimitConnectionError(content: string): boolean {
  const normalized = content.toLowerCase()
  return (
    normalized.includes("429") ||
    normalized.includes("rate limit") ||
    normalized.includes("rate_limit") ||
    normalized.includes("quota") ||
    normalized.includes("resource_exhausted") ||
    normalized.includes("too many requests")
  )
}

function isCredentialConnectionError(content: string): boolean {
  const normalized = content.toLowerCase()
  return (
    !isRateLimitConnectionError(normalized) &&
    (normalized.includes("model needs credentials") ||
      normalized.includes("credential was missing or rejected") ||
      (normalized.includes("error calling llm") &&
        (normalized.includes("no connected db") ||
          normalized.includes("check credentials") ||
          normalized.includes("credential"))))
  )
}

function isTimeoutError(content: string): boolean {
  const normalized = content.toLowerCase()
  return (
    normalized.includes("time limit") ||
    normalized.includes("timed out") ||
    normalized.includes("timeout")
  )
}

function isBudgetError(content: string): boolean {
  const normalized = content.toLowerCase()
  return (
    normalized.includes("budget exhausted") ||
    normalized.includes("context budget") ||
    normalized.includes("safety limit")
  )
}

type ErrorCategory =
  "rate-limit" | "credential" | "authorization" | "entitlement" | "timeout" | "budget" | "generic"

function classifyErrorContent(content: string): ErrorCategory {
  const code = content.split(/\r?\n/, 1)[0] || content
  if (code === "miki_error_provider_api_key") return "credential"
  if (code === "miki_error_provider_authorization") return "authorization"
  if (code === "miki_error_provider_entitlement") return "entitlement"
  if (code === "miki_error_provider_rate_limit") return "rate-limit"
  if (code === "miki_error_token_limit" || code === "miki_error_execution_limit") return "budget"
  if (code === "miki_error_run_timeout" || code === "miki_error_run_stalled" || code === "miki_error_queue_timeout") return "timeout"
  if (isRateLimitConnectionError(content)) return "rate-limit"
  if (isCredentialConnectionError(content)) return "credential"
  if (isTimeoutError(content)) return "timeout"
  if (isBudgetError(content)) return "budget"
  return "generic"
}

export const AssistantMessage = memo(function AssistantMessage({
  content,
  isStreaming = false,
  selected = false,
  subtleActions = false,
  onSelect,
  attachments = EMPTY_ATTACHMENTS,
  kind = "normal",
  modelName,
  toolCalls = EMPTY_TOOL_CALLS,
  messageStrategy = "single",
  messageSequence,
  messageTotal,
  timestamp = "",
  canRetry = true,
  onEdit,
  onDelete,
  onFork,
  onRetry,
  onInspect,
}: AssistantMessageProps) {
  const { t } = useTranslation()
  const actionLabels = useMessageActionLabels()
  const isThought = kind === "thought"
  const isToolCalls = kind === "tool_calls"
  const isActionUpdate = kind === "action_update"
  const isError = kind === "error"
  const isCollapsedBlock = isThought || isToolCalls
  const trimmedContent = content.trim()
  const errorLine = trimmedContent.split(/\r?\n/, 1)[0] || ""
  const errorCode = isError && errorLine.startsWith("miki_error_") ? errorLine.slice("miki_error_".length) : ""
  const errorContext = errorCode ? trimmedContent.split(/\r?\n/).slice(1).join("\n").trim() : ""
  const translatedSystemError = errorCode
    ? [t(`chat.errors.codes.${errorCode}`, { defaultValue: t("chat.errors.genericTitle", { defaultValue: "Something went wrong" }) }), errorContext].filter(Boolean).join("\n\n")
    : trimmedContent
  const hasText = trimmedContent.length > 0
  const hasToolCalls = toolCalls.length > 0
  const toolSummary = useMemo(() => summarizeToolCalls(toolCalls), [toolCalls])
  const toolDuration =
    toolSummary.totalDurationMs === undefined
      ? ""
      : formatToolDuration(toolSummary.totalDurationMs, t)
  const imageAttachments = useMemo(
    () => attachments.filter((attachment) => attachment.type === "image"),
    [attachments],
  )
  const mediaAttachments = useMemo(
    () => attachments.filter(isPlayableAttachment),
    [attachments],
  )
  const fileAttachments = useMemo(
    () =>
      attachments.filter(
        (attachment) =>
          attachment.type !== "image" && !isPlayableAttachment(attachment),
      ),
    [attachments],
  )
  const [isExpanded, setIsExpanded] = useState(true)
  const formattedTimestamp =
    timestamp !== "" ? formatMessageTime(timestamp) : ""
  const collapsedLabel = isThought
    ? t("chat.reasoningLabel")
    : t("chat.toolCallsLabel")
  const trimmedModelName = modelName?.trim() ?? ""
  const errorCategory = useMemo(
    () => (isError && hasText ? classifyErrorContent(trimmedContent) : null),
    [isError, hasText, trimmedContent],
  )
  const showErrorDetails = !(isError && errorCategory === "rate-limit")
  const visibleContent = isActionUpdate
    ? visibleAssistantContent(trimmedContent)
    : isError && errorCode
      ? translatedSystemError
      : trimmedContent
  return (
    <div className="group/message flex w-full max-w-[var(--chat-message-max)] flex-col gap-1 px-0">
      {(hasText || isCollapsedBlock || hasToolCalls) && (
        <>
        <div
          data-chat-bubble="assistant"
          data-chat-kind={isError ? "error" : undefined}
          data-chat-strategy={messageStrategy}
          className={cn(
            "group group/message-bubble relative flex w-full max-w-[var(--chat-message-max)] flex-col",
            isThought &&
              "w-full border-transparent bg-transparent px-0 py-0 shadow-none [background:transparent] [box-shadow:none]",
            isToolCalls && hasToolCalls && "cursor-pointer",
            isError &&
              "[border-color:var(--chat-error-border)] [background:var(--chat-error-bubble)] [box-shadow:none]",
            isError &&
              errorCategory === "rate-limit" &&
              "border border-amber-500/20 bg-amber-500/[0.06] px-3 py-2",
          )}
          onClick={() => {
            onSelect?.()
            if (isToolCalls && hasToolCalls)
              setIsExpanded((expanded) => !expanded)
          }}
          onKeyDown={(event) => {
            if (
              isToolCalls &&
              hasToolCalls &&
              (event.key === "Enter" || event.key === " ")
            ) {
              event.preventDefault()
              setIsExpanded((expanded) => !expanded)
            }
          }}
          role={isToolCalls && hasToolCalls ? "button" : undefined}
          tabIndex={isToolCalls && hasToolCalls ? 0 : undefined}
          aria-expanded={isToolCalls && hasToolCalls ? isExpanded : undefined}
          title={formattedTimestamp || undefined}
        >
          {!isCollapsedBlock && !isError && (
            <div className="miki-agent-output__header" aria-label="Miki agent response">
              <span className="miki-agent-output__identity">MIKI</span>
              <span className="miki-agent-output__state">{messageStrategy.replace("_", " ")}</span>
              {messageTotal && messageTotal > 1 && messageSequence ? (
                <span className="miki-agent-output__sequence">{messageSequence}/{messageTotal}</span>
              ) : null}
            </div>
          )}
          <div
            className={cn(
              "relative min-w-0 max-w-full [color:var(--chat-assistant-text)]",
              isCollapsedBlock && "text-muted-foreground",
              isError && "[color:var(--chat-error-text)]",
            )}
          >
            {isActionUpdate && hasText && (
              <div
                data-chat-action-update="true"
                className="text-muted-foreground/80 bg-primary/5 inline-flex max-w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-[12px] leading-5"
              >
                <IconTool
                  className="text-primary size-3.5 shrink-0 animate-pulse"
                  aria-hidden="true"
                />
                <span className="min-w-0 truncate">{visibleContent}</span>
              </div>
            )}
            {isCollapsedBlock && (
              <button
                type="button"
                className="text-muted-foreground/75 hover:text-muted-foreground focus-visible:ring-ring/25 mb-1 flex w-full cursor-pointer items-center justify-between rounded-md px-0 py-1 text-left text-[13px] font-medium transition-[color,box-shadow] select-none focus-visible:ring-2 focus-visible:outline-none"
                onClick={(event) => {
                  event.stopPropagation()
                  setIsExpanded((expanded) => !expanded)
                }}
                aria-expanded={isExpanded}
                aria-label={t("chat.toggleAssistantDetails", {
                  defaultValue: "Toggle assistant details",
                })}
              >
                <div className="flex items-center gap-1.5">
                  {isThought ? (
                    <IconBrain
                      className="size-3.5 opacity-75"
                      aria-hidden="true"
                    />
                  ) : (
                    <IconTool
                      className="size-3.5 opacity-75"
                      aria-hidden="true"
                    />
                  )}
                  <span>
                    {isToolCalls && hasToolCalls
                      ? t("chat.tools.used", {
                          count: toolCalls.length,
                          defaultValue: "Used {{count}} tools",
                        })
                      : collapsedLabel}
                  </span>
                  {isToolCalls && hasToolCalls && toolSummary.hasStatus && (
                    <ToolStatusMark summary={toolSummary} />
                  )}
                  {isToolCalls && hasToolCalls && toolDuration && (
                    <span className="text-muted-foreground/60 text-[12px] font-normal tabular-nums">
                      {toolDuration}
                    </span>
                  )}
                  {trimmedModelName && (
                    <span className="text-muted-foreground/45">
                      {trimmedModelName}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  {formattedTimestamp && (
                    <span className="sr-only">{formattedTimestamp}</span>
                  )}
                  <IconChevronDown
                    className={cn(
                      "size-3.5 opacity-100 transition-transform duration-200",
                      isExpanded ? "rotate-180" : "",
                    )}
                    aria-hidden="true"
                  />
                </div>
              </button>
            )}
            {(!isCollapsedBlock || isExpanded) &&
              isToolCalls &&
              hasToolCalls && (
                <div className="flex flex-col gap-0 px-2.5 pt-0 pb-1">
                  {toolCalls.map((toolCall, index) => {
                    const explanation =
                      toolCall.extraContent?.toolFeedbackExplanation?.trim() ??
                      ""
                    const toolName = toolCall.function?.name?.trim() ?? ""
                    const toolArguments =
                      toolCall.function?.arguments?.trim() ?? ""
                    const hasFunctionSummary = toolName || toolArguments

                    if (!explanation && !hasFunctionSummary) {
                      return null
                    }

                    return (
                      <div
                        key={toolCall.id ?? `${toolName}-${index}`}
                        className={cn(
                          "flex flex-col gap-1",
                          index > 0 && "border-border/30 border-t",
                        )}
                      >
                        {explanation && (
                          <div className="flex flex-col gap-1">
                            <div className="text-muted-foreground/55 text-[10px] font-medium tracking-wide uppercase">
                              {t("chat.toolCallExplanationLabel")}
                            </div>
                            <div className="prose dark:prose-invert prose-p:my-0 prose-p:whitespace-pre-wrap max-w-none text-[12px] leading-5 [overflow-wrap:anywhere] break-words opacity-75">
                              <Suspense
                                fallback={
                                  <span className="animate-pulse opacity-50">
                                    ...
                                  </span>
                                }
                              >
                                <MarkdownRenderer content={explanation} />
                              </Suspense>
                            </div>
                          </div>
                        )}

                        {hasFunctionSummary && (
                          <div
                            className="flex flex-col gap-1"
                          >
                            <div className="text-muted-foreground/55 text-[11px] font-medium tracking-wide uppercase">
                              {t("chat.toolCallFunctionLabel")}
                            </div>
                            <div className="bg-background/45 flex flex-col gap-1 rounded-md px-2 py-1.5">
                              {toolName && !toolArguments && (
                                <div className="text-foreground/75 font-mono text-[12px] font-semibold">
                                  {toolName}
                                </div>
                              )}
                              {toolArguments && (
                                <MessageCodeBlock
                                  code={toolArguments}
                                  language="json"
                                  label={
                                    toolName || t("chat.toolCallArgumentsLabel")
                                  }
                                  className="my-0 shadow-none"
                                  bodyClassName="px-3 py-2 text-[12px] leading-relaxed"
                                />
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
            {isError && errorCategory && (
              <div className="py-0.5 text-[14px] leading-6">
                <div
                  data-chat-alert={errorCategory}
                  className={cn(
                    "inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-md px-2 py-1",
                    errorCategory === "rate-limit" && "gap-2 px-0 py-0",
                  )}
                >
                  {errorCategory === "rate-limit" ? (
                    <IconClock
                      className="size-4 shrink-0 text-amber-600 dark:text-amber-300"
                      aria-hidden="true"
                    />
                  ) : errorCategory === "timeout" ? (
                    <IconClock
                      className="size-3.5 shrink-0 [color:var(--chat-alert-icon)]"
                      aria-hidden="true"
                    />
                  ) : errorCategory === "budget" ? (
                    <IconGauge
                      className="size-3.5 shrink-0 [color:var(--chat-alert-icon)]"
                      aria-hidden="true"
                    />
                  ) : (
                    <IconAlertCircle
                      className="size-3.5 shrink-0 [color:var(--chat-alert-icon)]"
                      aria-hidden="true"
                    />
                  )}
                  <span className="min-w-0 flex-1 text-[12.5px] leading-5 font-semibold [color:var(--chat-alert-text)]">
                    {errorCategory === "rate-limit" &&
                      <span className="flex min-w-0 flex-col">
                        <span className="truncate text-amber-900 dark:text-amber-100">
                          {t("chat.errors.rateLimitTitle", { defaultValue: "Model is taking a breather" })}
                        </span>
                        <span className="font-normal text-[11px] text-amber-800/70 dark:text-amber-200/70">
                          {t("chat.errors.rateLimitHint", { defaultValue: "Try again in a moment" })}
                        </span>
                      </span>}
                    {errorCategory === "credential" &&
                      t("chat.errors.credentialsTitle", {
                        defaultValue: "Model needs credentials",
                      })}
                    {errorCategory === "authorization" &&
                      t("chat.errors.codes.provider_authorization", {
                        defaultValue: "The provider rejected this model's authorization. Check its permissions on the Models page.",
                      })}
                    {errorCategory === "entitlement" &&
                      t("chat.errors.codes.provider_entitlement", {
                        defaultValue: "This provider needs billing or credits. Configure it on the Models page.",
                      })}
                    {errorCategory === "timeout" &&
                      t("chat.errors.timeoutTitle", {
                        defaultValue: "Stopped — time limit reached",
                      })}
                    {errorCategory === "budget" &&
                      t("chat.errors.budgetTitle", {
                        defaultValue: "Stopped — context limit reached",
                      })}
                    {errorCategory === "generic" &&
                      t("chat.errors.genericTitle", {
                        defaultValue: "Something went wrong",
                      })}
                  </span>
                  {errorCategory === "rate-limit" && canRetry && onRetry && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 shrink-0 rounded-md px-2 text-[11px] font-semibold text-amber-900 hover:bg-amber-500/10 hover:text-amber-950 dark:text-amber-100 dark:hover:text-amber-50"
                      onClick={(event) => {
                        event.stopPropagation()
                        onRetry()
                      }}
                    >
                      <IconRefresh className="mr-1.5 size-3.5" aria-hidden="true" />
                      {t("chat.actions.retry", { defaultValue: "Retry" })}
                    </Button>
                  )}
                  {errorCategory === "credential" && (
                    <Button
                      asChild
                      variant="ghost"
                      size="icon"
                      className="size-6 shrink-0 rounded-md bg-transparent [color:var(--chat-alert-text)] hover:bg-transparent hover:[color:var(--chat-alert-icon)]"
                    >
                      <a
                        href="/models"
                        aria-label={t("chat.errors.openCredentials", {
                          defaultValue: "Credentials",
                        })}
                        title={t("chat.errors.openCredentials", {
                          defaultValue: "Credentials",
                        })}
                      >
                        <IconKey className="size-3.5" />
                      </a>
                    </Button>
                  )}
                  {errorCategory === "entitlement" && (
                    <Button asChild variant="ghost" size="sm" className="h-7 shrink-0 rounded-md px-2 text-[11px] font-semibold">
                      <a href="/models">{t("chat.errors.configureModel", { defaultValue: "Configure model" })}</a>
                    </Button>
                  )}
                </div>
              </div>
            )}

            {!isActionUpdate &&
              (!isCollapsedBlock || isExpanded) &&
              !isToolCalls &&
              hasText &&
              showErrorDetails && (
                <div
                  className={cn(
                    "prose dark:prose-invert prose-headings:mt-3 prose-headings:mb-1.5 prose-headings:text-[0.95em] prose-headings:font-semibold prose-li:my-0.5 prose-ol:my-2 prose-ul:my-2 prose-p:my-2 prose-pre:my-2 prose-pre:overflow-x-auto prose-pre:rounded-lg prose-pre:bg-muted/50 prose-pre:p-0 prose-pre:text-foreground prose-table:my-3 relative max-w-none [overflow-wrap:anywhere] break-words",
                    isThought
                      ? "prose-p:my-0 prose-p:whitespace-pre-wrap py-0 text-[13px] leading-6 opacity-70"
                    : "prose-p:whitespace-pre-wrap py-0 text-[13px] [line-height:1.4rem]",
                    isError && "text-[13px] opacity-90",
                  )}
                >
                  <Suspense
                    fallback={
                      <div className="animate-pulse py-1 text-sm opacity-50">
                        Loading format...
                      </div>
                  }
                  >
                    <MarkdownRenderer content={visibleContent} streaming={isStreaming} />
                  </Suspense>
                  {!isThought && <LinkPreviewCards content={content} />}
                </div>
              )}
          </div>

        </div>
        {!isCollapsedBlock && !isActionUpdate && hasText && (
          <MessageActionBar
            content={content}
            labels={actionLabels}
            modelName={trimmedModelName || undefined}
            timestamp={formattedTimestamp || undefined}
            align="start"
            placement="inline"
            className="mt-1"
            visible={selected || subtleActions}
            subtle={subtleActions && !selected}
            canRetry={canRetry}
            onEdit={onEdit}
            onDelete={onDelete}
            onFork={onFork}
            onRetry={onRetry}
            onInspect={onInspect}
          />
        )}
        </>
      )}

      {imageAttachments.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-2">
          {imageAttachments.map((attachment, index) => (
            <a
              key={`${attachment.url}-${index}`}
              href={attachment.url}
              target="_blank"
              rel="noreferrer"
              className="group/img bg-muted/30 focus-visible:ring-ring/30 border-border/60 relative overflow-hidden rounded-xl border transition-colors focus-visible:ring-2 focus-visible:outline-none"
            >
              <img
                src={attachment.url}
                alt={attachment.filename || t("chat.attachedImage")}
                width={560}
                height={320}
                loading="lazy"
                decoding="async"
                className="max-h-80 max-w-[280px] object-contain transition-transform duration-300 group-hover/img:scale-[1.02]"
              />
              <div className="absolute inset-0 bg-black/0 transition-colors group-hover/img:bg-black/10 dark:group-hover/img:bg-black/20" />
            </a>
          ))}
        </div>
      )}

      {mediaAttachments.length > 0 && (
        <div className="mt-2 flex flex-col gap-2">
          {mediaAttachments.map((attachment, index) => (
            <MediaPlayerAttachment
              key={`${attachment.url}-${index}`}
              attachment={attachment}
              downloadLabel={t("chat.downloadFile")}
            />
          ))}
        </div>
      )}

      {fileAttachments.length > 0 && (
        <div className="mt-1 flex flex-wrap gap-1.5">
          {fileAttachments.map((attachment, index) => (
            <AttachmentCard
              key={`${attachment.url}-${index}`}
              attachment={attachment}
              downloadLabel={t("chat.downloadFile")}
            />
          ))}
        </div>
      )}
    </div>
  )
})
