import fs from "node:fs"
import path from "node:path"
import {
  MEDIA_ROUTE,
  resolveMediaPath,
  type AttachmentContext,
  type ChatAttachmentPayload,
} from "./chat-attachments.js"

export type OutboundSource = "auto_proof" | "chat_send_file" | "proactive"

export type RejectionReason =
  | "internal_screenshot_unrequested"
  | "unresolvable_or_blocked_path"
  | "empty_file"
  | "duplicate_attachment"
  | "invalid_attachment_url"
  | "model_flag_without_user_intent"

export interface RejectedAttachment {
  attachment: ChatAttachmentPayload
  reason: RejectionReason
  detail: string
}

export interface OutboundVerificationInput {
  /** User's canonical prompt for this turn (or undefined for proactive/background runs). */
  userPrompt?: string
  /** Outbound text or caption accompanying the attachments. */
  text?: string
  /** Candidate attachments proposed for delivery. */
  attachments: ChatAttachmentPayload[]
  /** Origin of the attachments; auto_proof is stricter than explicit chat_send_file. */
  source: OutboundSource
  /** Attachment path roots for realpath resolution. */
  attachmentContext: AttachmentContext
  /** Model-provided allow_screenshot hint; never sufficient on its own without userPrompt intent. */
  modelAllowScreenshot?: boolean
  /** Real paths already delivered in this run via chat_send_file (prevents double-attach). */
  alreadyDeliveredPaths?: ReadonlySet<string>
}

export interface OutboundVerificationResult {
  allowed: ChatAttachmentPayload[]
  rejected: RejectedAttachment[]
  /** Whether the user's prompt explicitly requested a screenshot / visual capture. */
  userRequestedScreenshot: boolean
  /** Non-fatal warnings for logging / telemetry. */
  warnings: string[]
}

const INTERNAL_SCREENSHOT_NAME_RE =
  /^(?:computer|browser|screenshot)_[A-Za-z0-9_.-]+\.(?:png|jpe?g|webp|bmp|gif)$/i

function realOrResolved(target: string): string {
  try {
    return fs.realpathSync(target)
  } catch {
    return path.resolve(target)
  }
}

function isInside(root: string, target: string): boolean {
  const rel = path.relative(root, target)
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel))
}

function rawPathFromAttachmentUrl(rawUrl: string): string | null {
  if (!rawUrl || rawUrl.startsWith("data:")) return null
  try {
    const parsed = new URL(rawUrl, "http://miki.local")
    if (parsed.pathname !== MEDIA_ROUTE) return null
    return parsed.searchParams.get("path")
  } catch {
    return null
  }
}

export function isInternalScreenshotPath(
  filePath: string,
  attachmentContext: AttachmentContext,
): boolean {
  const normalized = filePath.replaceAll("\\", "/")
  const base = path.posix.basename(normalized)

  if (attachmentContext.dataRoot) {
    const screenshotsRoot = realOrResolved(path.join(attachmentContext.dataRoot, "screenshots"))
    const target = realOrResolved(filePath)
    if (isInside(screenshotsRoot, target)) return true
  }

  if (/(?:^|\/)screenshots\/[^/]+\.(?:png|jpe?g|webp|bmp|gif)$/i.test(normalized)) return true
  if (INTERNAL_SCREENSHOT_NAME_RE.test(base)) return true

  return false
}

export function verifyOutboundAttachments(
  input: OutboundVerificationInput,
): OutboundVerificationResult {
  // Decided by meaning before this point; this function never reads the words of a message.
  const userRequestedScreenshot = input.modelAllowScreenshot === true
  const allowInternalScreenshots = userRequestedScreenshot

  const seenRealPaths = new Set<string>(input.alreadyDeliveredPaths ?? [])
  const allowed: ChatAttachmentPayload[] = []
  const rejected: RejectedAttachment[] = []
  const warnings: string[] = []

  for (const attachment of input.attachments) {
    const rawPath = rawPathFromAttachmentUrl(attachment.url)
    if (!rawPath) {
      rejected.push({
        attachment,
        reason: "invalid_attachment_url",
        detail: `Attachment "${attachment.filename}" does not use ${MEDIA_ROUTE}?path=...`,
      })
      continue
    }

    const real = resolveMediaPath(rawPath, input.attachmentContext)
    if (!real) {
      rejected.push({
        attachment,
        reason: "unresolvable_or_blocked_path",
        detail: `Attachment "${attachment.filename}" failed resolveMediaPath (missing, outside served roots, or blocked basename).`,
      })
      continue
    }

    try {
      const stat = fs.statSync(real)
      if (!stat.isFile() || stat.size === 0) {
        rejected.push({
          attachment,
          reason: "empty_file",
          detail: `Attachment "${attachment.filename}" is empty or not a regular file.`,
        })
        continue
      }
    } catch {
      rejected.push({
        attachment,
        reason: "unresolvable_or_blocked_path",
        detail: `Attachment "${attachment.filename}" could not be stat'd.`,
      })
      continue
    }

    if (seenRealPaths.has(real)) {
      rejected.push({
        attachment,
        reason: "duplicate_attachment",
        detail: `Attachment "${attachment.filename}" was already delivered in this run.`,
      })
      continue
    }

    const isScreenshot = isInternalScreenshotPath(real, input.attachmentContext)
    if (isScreenshot && !allowInternalScreenshots) {
      rejected.push({
        attachment,
        reason: input.modelAllowScreenshot ? "model_flag_without_user_intent" : "internal_screenshot_unrequested",
        detail: `Blocked internal observation screenshot "${attachment.filename}" (source=${input.source}, userRequested=${userRequestedScreenshot}).`,
      })
      continue
    }

    seenRealPaths.add(real)
    allowed.push(attachment)
  }

  return { allowed, rejected, userRequestedScreenshot, warnings }
}
