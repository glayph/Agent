import {
  IconAlertCircle,
  IconClock,
  IconGauge,
  IconKey,
  IconRefresh,
} from "@tabler/icons-react"
import { Suspense, lazy, memo, useMemo } from "react"
import { useTranslation } from "react-i18next"

import {
  AttachmentCard,
  MediaPlayerAttachment,
} from "@/features/chat/components/attachment-card"
import { isPlayableAttachment } from "@/features/chat/components/attachment-kind"
import { LinkPreviewCards } from "@/features/chat/components/link-preview-cards"
import { MessageActionBar } from "@/features/chat/components/message-action-bar"
import { useMessageActionLabels } from "@/features/chat/components/use-message-action-labels"
import { formatMessageTime } from "@/hooks/use-miki-chat"
import { cn } from "@/lib/utils"
import { Button } from "@/shared/ui/button"
import { type ChatAttachment } from "@/store/chat"

const MarkdownRenderer = lazy(() => import("./markdown-renderer"))

interface AssistantMessageProps {
  id: string
  content: string
  isStreaming?: boolean
  selected?: boolean
  subtleActions?: boolean
  onSelect?: () => void
  attachments?: ChatAttachment[]
  isError?: boolean
  modelName?: string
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
  | "rate-limit"
  | "credential"
  | "authorization"
  | "entitlement"
  | "timeout"
  | "budget"
  | "generic"

function classifyErrorContent(content: string): ErrorCategory {
  const code = content.split(/\r?\n/, 1)[0] || content
  if (code === "miki_error_provider_api_key") return "credential"
  if (code === "miki_error_provider_authorization") return "authorization"
  if (code === "miki_error_provider_entitlement") return "entitlement"
  if (code === "miki_error_provider_rate_limit") return "rate-limit"
  if (
    code === "miki_error_token_limit" ||
    code === "miki_error_execution_limit"
  )
    return "budget"
  if (
    code === "miki_error_run_timeout" ||
    code === "miki_error_run_stalled" ||
    code === "miki_error_queue_timeout"
  )
    return "timeout"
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
  isError: isErrorMessage = false,
  modelName,
  messageStrategy = "single",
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
  const isError = isErrorMessage
  const trimmedContent = content.trim()
  const errorLine = trimmedContent.split(/\r?\n/, 1)[0] || ""
  const errorCode =
    isError && errorLine.startsWith("miki_error_")
      ? errorLine.slice("miki_error_".length)
      : ""
  const errorContext = errorCode
    ? trimmedContent.split(/\r?\n/).slice(1).join("\n").trim()
    : ""
  const translatedSystemError = errorCode
    ? [
        t(`chat.errors.codes.${errorCode}`, {
          defaultValue: t("chat.errors.genericTitle", {
            defaultValue: "Something went wrong",
          }),
        }),
        errorContext,
      ]
        .filter(Boolean)
        .join("\n\n")
    : trimmedContent
  const hasText = trimmedContent.length > 0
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
  const formattedTimestamp =
    timestamp !== "" ? formatMessageTime(timestamp) : ""
  const errorCategory = useMemo(
    () => (isError && hasText ? classifyErrorContent(trimmedContent) : null),
    [isError, hasText, trimmedContent],
  )
  const showErrorMessage = !(isError && errorCategory === "rate-limit")
  const visibleContent =
    isError && errorCode ? translatedSystemError : trimmedContent
  return (
    <div className="group/message relative flex w-full max-w-[var(--chat-message-max)] flex-col gap-1 px-0">
      {hasText && (
        <>
          <div
            data-chat-bubble="assistant"
            data-chat-kind={isError ? "error" : undefined}
            data-chat-strategy={messageStrategy}
            className={cn(
              "group group/message-bubble relative flex w-full max-w-[var(--chat-message-max)] flex-col",
              isError &&
                "[border-color:var(--chat-error-border)] [box-shadow:none] [background:var(--chat-error-bubble)]",
              isError &&
                errorCategory === "rate-limit" &&
                "border border-amber-500/20 bg-amber-500/[0.06] px-3 py-2",
            )}
            onClick={onSelect}
            title={formattedTimestamp || undefined}
          >
            <div
              className={cn(
                "relative max-w-full min-w-0 [color:var(--chat-assistant-text)]",
                isError && "[color:var(--chat-error-text)]",
              )}
            >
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
                      {errorCategory === "rate-limit" && (
                        <span className="flex min-w-0 flex-col">
                          <span className="truncate text-amber-900 dark:text-amber-100">
                            {t("chat.errors.rateLimitTitle", {
                              defaultValue: "Model is taking a breather",
                            })}
                          </span>
                          <span className="text-[11px] font-normal text-amber-800/70 dark:text-amber-200/70">
                            {t("chat.errors.rateLimitHint", {
                              defaultValue: "Try again in a moment",
                            })}
                          </span>
                        </span>
                      )}
                      {errorCategory === "credential" &&
                        t("chat.errors.credentialsTitle", {
                          defaultValue: "Model needs credentials",
                        })}
                      {errorCategory === "authorization" &&
                        t("chat.errors.codes.provider_authorization", {
                          defaultValue:
                            "The provider rejected this model's authorization. Check its permissions on the Models page.",
                        })}
                      {errorCategory === "entitlement" &&
                        t("chat.errors.codes.provider_entitlement", {
                          defaultValue:
                            "This provider needs billing or credits. Configure it on the Models page.",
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
                        <IconRefresh
                          className="mr-1.5 size-3.5"
                          aria-hidden="true"
                        />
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
                      <Button
                        asChild
                        variant="ghost"
                        size="sm"
                        className="h-7 shrink-0 rounded-md px-2 text-[11px] font-semibold"
                      >
                        <a href="/models">
                          {t("chat.errors.configureModel", {
                            defaultValue: "Configure model",
                          })}
                        </a>
                      </Button>
                    )}
                  </div>
                </div>
              )}

              {hasText && showErrorMessage && (
                <div
                  className={cn(
                    "prose dark:prose-invert prose-headings:mt-3 prose-headings:mb-1.5 prose-headings:text-[0.95em] prose-headings:font-semibold prose-li:my-0.5 prose-ol:my-2 prose-ul:my-2 prose-p:my-2 prose-pre:my-2 prose-pre:overflow-x-auto prose-pre:rounded-lg prose-pre:bg-muted/50 prose-pre:p-0 prose-pre:text-foreground prose-table:my-3 relative max-w-none [overflow-wrap:anywhere] break-words",
                    "prose-p:whitespace-pre-wrap py-0 text-[13px] [line-height:1.4rem]",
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
                    <MarkdownRenderer
                      content={visibleContent}
                      streaming={isStreaming}
                    />
                  </Suspense>
                  <LinkPreviewCards content={content} />
                </div>
              )}
            </div>
          </div>
          {hasText && (
            <MessageActionBar
              content={content}
              labels={actionLabels}
              modelName={modelName?.trim() || undefined}
              timestamp={formattedTimestamp || undefined}
              align="start"
              placement="floating"
              className="left-0"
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
