import { randomUUID } from "node:crypto"
import type Database from "@miki/sqlite"
import type { ChatMediaDelivery } from "./chat-send-file-tool.js"
import type { RunStream } from "./stream-hub.js"
import type { AttachmentContext } from "./chat-attachments.js"
import { verifyOutboundAttachments, type RejectedAttachment } from "./outbound-verifier.js"

interface SocketLike {
  readyState: number
  OPEN: number
  send(data: string): void
}

export interface ChatMediaDeliveryDeps {
  confirmScreenshotRequest?: (userPrompt: string) => Promise<boolean>
  db: Database.Database
  now: () => string
  /** Live stream of a chat run, if the run is still streaming to a conversation. */
  getStream: (runId: string) => RunStream | undefined
  publish: (stream: RunStream, type: string, payload: Record<string, unknown>) => void
  ensureSession: (sessionId: string) => void
  /** Browsers that receive messages from runs that have no chat stream. */
  proactiveSockets: Iterable<SocketLike>
  /** Optional hook to mirror delivered media into external channels (e.g. Telegram). */
  onDelivered?: (info: { messageId: string; sessionId: string; caption: string; attachments: ChatMediaDelivery["attachments"] }) => void
  /** Optional outbound verification context to block unrequested internal screenshots. */
  getAttachmentContext?: () => AttachmentContext
  getUserPrompt?: (runId: string) => string | undefined
  onBlocked?: (info: { runId: string; sessionId: string; rejected: RejectedAttachment[]; warnings: string[] }) => void
}

/**
 * Shows files the agent sent with chat_send_file as their own chat message.
 * A run streaming to a chat posts it live into that conversation; a background run
 * (autonomy, scheduler) posts it to the main chat as a proactive message. Either way the
 * row is stored first, so the files are still there after a refresh or restart.
 */
export function createChatMediaDelivery(deps: ChatMediaDeliveryDeps): (delivery: ChatMediaDelivery) => Promise<void> {
  return async (delivery) => {
    const stream = deps.getStream(delivery.runId)
    const userPrompt = delivery.userPrompt ?? deps.getUserPrompt?.(delivery.runId)
    // Asked only when the model wants to send an internal screenshot. Any doubt or failure means no.
    const allowScreenshot = delivery.allowScreenshot === true && Boolean(userPrompt)
      && Boolean(await deps.confirmScreenshotRequest?.(userPrompt!).catch(() => false))
    const verified = deps.getAttachmentContext
      ? verifyOutboundAttachments({
          userPrompt,
          text: delivery.caption,
          attachments: delivery.attachments,
          source: stream && !stream.done ? "chat_send_file" : "proactive",
          attachmentContext: deps.getAttachmentContext(),
          modelAllowScreenshot: allowScreenshot,
        })
      : { allowed: delivery.attachments, rejected: [], userRequestedScreenshot: false, warnings: [] }
    if (verified.rejected.length > 0 || verified.warnings.length > 0) {
      deps.onBlocked?.({
        runId: delivery.runId,
        sessionId: stream?.sessionId ?? delivery.sessionId ?? "miki-main-chat",
        rejected: verified.rejected,
        warnings: verified.warnings,
      })
    }
    if (verified.allowed.length === 0 && !delivery.caption.trim()) return

    const messageId = randomUUID()
    const createdAt = deps.now()
    const attachmentsJson = JSON.stringify(verified.allowed)

    if (stream && !stream.done) {
      deps.db.prepare("INSERT INTO chat_messages(id,session_id,role,content,created_at,kind,model_name,context_id,attachments_json,reply_to_message_id) VALUES(?,?,?,?,?,?,?,?,?,?)")
        .run(messageId, stream.sessionId, "assistant", delivery.caption, createdAt, "normal", null, stream.contextId, attachmentsJson, stream.replyToMessageId ?? null)
      deps.db.prepare("UPDATE chat_sessions SET updated_at=? WHERE id=?").run(createdAt, stream.sessionId)
      deps.publish(stream, "message.create", {
        message_id: messageId,
        content: delivery.caption,
        kind: "normal",
        attachments: verified.allowed,
      })
      deps.onDelivered?.({ messageId, sessionId: stream.sessionId, caption: delivery.caption, attachments: verified.allowed })
      return
    }

    const sessionId = delivery.sessionId || "miki-main-chat"
    deps.ensureSession(sessionId)
    // `proactive:result:*` rows stay visible in the chat history after a refresh.
    deps.db.prepare("INSERT INTO chat_messages(id,session_id,role,content,created_at,kind,model_name,context_id,attachments_json) VALUES(?,?,?,?,?,?,?,?,?)")
      .run(messageId, sessionId, "assistant", delivery.caption, createdAt, "normal", null, `proactive:result:${delivery.runId}`, attachmentsJson)
    deps.db.prepare("UPDATE chat_sessions SET updated_at=? WHERE id=?").run(createdAt, sessionId)
    const frame = JSON.stringify({
      type: "proactive.message",
      timestamp: Date.now(),
      payload: {
        message_id: messageId,
        session_id: sessionId,
        content: delivery.caption,
        kind: "normal",
        proactive: true,
        source: "chat_send_file",
        run_id: delivery.runId,
        attachments: verified.allowed,
      },
    })
    for (const socket of deps.proactiveSockets) {
      if (socket.readyState !== socket.OPEN) continue
      try { socket.send(frame) } catch { /* a dead socket must not lose the stored message */ }
    }
    deps.onDelivered?.({ messageId, sessionId, caption: delivery.caption, attachments: verified.allowed })
  }
}
