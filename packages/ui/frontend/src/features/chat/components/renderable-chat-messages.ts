import type { ChatMessage } from "@/store/chat"

/**
 * Keep the transcript focused on user prompts and assistant answers while
 * preserving the chronological order supplied by the store/history API.
 * Internal reasoning, tool-call details, and runtime progress are not rendered
 * in the conversation.
 */
export function getRenderableChatMessages(messages: ChatMessage[]): ChatMessage[] {
  return messages.filter((message) => {
    if (message.role === "user") return true
    if (message.role !== "assistant") return false
    if (message.kind && message.kind !== "normal" && message.kind !== "error") {
      return false
    }

    return (
      !message.notificationKind ||
      message.notificationKind === "result" ||
      message.notificationKind === "discovery"
    )
  })
}
