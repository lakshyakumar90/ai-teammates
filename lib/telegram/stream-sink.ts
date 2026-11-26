import type { StreamEvent } from "../ai/core/types"
import {
  splitTelegramMessage,
  TELEGRAM_MAX_MESSAGE_LENGTH,
  type TelegramApiClient,
} from "./api"

export interface TelegramStreamSinkOptions {
  api: TelegramApiClient
  chatId: string | number
  threadId?: number
  throttleMs?: number
  now?: () => number
}

/**
 * Throttled Telegram sink that posts an initial "Thinking..." placeholder,
 * edits it at most once every `throttleMs` (default 1000ms), and splits final
 * outputs cleanly across Telegram's 4096-char limit.
 */
export function createTelegramStreamSink(options: TelegramStreamSinkOptions) {
  const throttleMs = options.throttleMs ?? 1000
  const now = options.now ?? Date.now

  let placeholderId: number | null = null
  let buffer = ""
  let lastFlushedText = ""
  let lastEditAt = 0

  async function ensurePlaceholder() {
    if (placeholderId !== null) return placeholderId
    const sent = await options.api.sendMessage({
      chatId: options.chatId,
      text: "Thinking...",
      messageThreadId: options.threadId,
    })
    placeholderId = sent.message_id
    lastEditAt = now()
    return placeholderId
  }

  async function flushPartial(force = false) {
    const trimmed = buffer.trim()
    if (!trimmed || trimmed === lastFlushedText) return
    const elapsed = now() - lastEditAt
    if (!force && elapsed < throttleMs) return

    const msgId = await ensurePlaceholder()
    const preview =
      trimmed.length > TELEGRAM_MAX_MESSAGE_LENGTH
        ? trimmed.slice(0, TELEGRAM_MAX_MESSAGE_LENGTH - 3) + "..."
        : trimmed

    await options.api.editMessageText({
      chatId: options.chatId,
      messageId: msgId,
      text: preview,
    })
    lastFlushedText = trimmed
    lastEditAt = now()
  }

  return {
    async init() {
      await ensurePlaceholder()
    },

    async handleEvent(event: StreamEvent) {
      if (event.type === "text_delta") {
        buffer += event.text
        await flushPartial(false)
      } else if (event.type === "approval_required") {
        const argsPreview = JSON.stringify(event.args, null, 2).slice(0, 800)
        await options.api.sendMessage({
          chatId: options.chatId,
          messageThreadId: options.threadId,
          text: `Approval required for tool \`${event.toolName}\`:\n\`\`\`\n${argsPreview}\n\`\`\``,
          parseMode: "Markdown",
          inlineKeyboard: [
            [
              {
                text: "Approve",
                callback_data: `approve:${event.approvalId}`,
              },
              {
                text: "Reject",
                callback_data: `reject:${event.approvalId}`,
              },
            ],
          ],
        })
      } else if (event.type === "error") {
        const msgId = await ensurePlaceholder()
        await options.api.editMessageText({
          chatId: options.chatId,
          messageId: msgId,
          text: `Error: ${event.message}`,
        })
      } else if (event.type === "done") {
        if (event.finishReason === "approval_paused") {
          await flushPartial(true)
          return
        }
        const finalText = buffer.trim() || "Done."
        const chunks = splitTelegramMessage(
          finalText,
          TELEGRAM_MAX_MESSAGE_LENGTH
        )
        const msgId = await ensurePlaceholder()
        await options.api.editMessageText({
          chatId: options.chatId,
          messageId: msgId,
          text: chunks[0],
        })
        for (let i = 1; i < chunks.length; i++) {
          await options.api.sendMessage({
            chatId: options.chatId,
            messageThreadId: options.threadId,
            text: chunks[i],
          })
        }
      }
    },
  }
}
