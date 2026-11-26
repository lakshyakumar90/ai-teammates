export const TELEGRAM_MAX_MESSAGE_LENGTH = 4096

export interface InlineKeyboardButton {
  text: string
  callback_data: string
}

export interface TelegramApiOptions {
  botToken?: string
  baseUrl?: string
  fetchImpl?: typeof fetch
}

export interface TelegramMessageResult {
  message_id: number
  chat: { id: number | string }
  text?: string
}

export interface TelegramFileResult {
  file_id: string
  file_unique_id: string
  file_size?: number
  file_path?: string
}

export function splitTelegramMessage(
  text: string,
  maxLen: number = TELEGRAM_MAX_MESSAGE_LENGTH
): string[] {
  if (text.length <= maxLen) return [text]
  const chunks: string[] = []
  let remaining = text

  while (remaining.length > maxLen) {
    let splitAt = remaining.lastIndexOf("\n\n", maxLen)
    if (splitAt < maxLen * 0.5) {
      splitAt = remaining.lastIndexOf("\n", maxLen)
    }
    if (splitAt < maxLen * 0.5) {
      splitAt = remaining.lastIndexOf(" ", maxLen)
    }
    if (splitAt <= 0) {
      splitAt = maxLen
    }
    chunks.push(remaining.slice(0, splitAt).trimEnd())
    remaining = remaining.slice(splitAt).trimStart()
  }

  if (remaining.length > 0) {
    chunks.push(remaining)
  }
  return chunks
}

export function createTelegramApiClient(options: TelegramApiOptions = {}) {
  const token = options.botToken ?? process.env.TELEGRAM_BOT_TOKEN ?? ""
  const baseUrl = (options.baseUrl ?? "https://api.telegram.org").replace(
    /\/+$/,
    ""
  )
  const fetchFn = options.fetchImpl ?? fetch

  async function call<T>(
    method: string,
    payload: Record<string, unknown>
  ): Promise<T> {
    if (!token) {
      throw new Error("TELEGRAM_BOT_TOKEN is not configured.")
    }
    const res = await fetchFn(`${baseUrl}/bot${token}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    })
    const json = (await res.json()) as {
      ok: boolean
      result?: T
      description?: string
    }
    if (!res.ok || !json.ok) {
      throw new Error(
        `Telegram API ${method} failed (${res.status}): ${json.description ?? "unknown error"}`
      )
    }
    return json.result as T
  }

  return {
    sendMessage(params: {
      chatId: string | number
      text: string
      messageThreadId?: number
      parseMode?: "Markdown" | "MarkdownV2" | "HTML"
      inlineKeyboard?: InlineKeyboardButton[][]
    }) {
      return call<TelegramMessageResult>("sendMessage", {
        chat_id: params.chatId,
        text: params.text,
        ...(params.messageThreadId && params.messageThreadId > 0
          ? { message_thread_id: params.messageThreadId }
          : {}),
        ...(params.parseMode ? { parse_mode: params.parseMode } : {}),
        ...(params.inlineKeyboard
          ? { reply_markup: { inline_keyboard: params.inlineKeyboard } }
          : {}),
      })
    },

    editMessageText(params: {
      chatId: string | number
      messageId: number
      text: string
      parseMode?: "Markdown" | "MarkdownV2" | "HTML"
      inlineKeyboard?: InlineKeyboardButton[][]
    }) {
      return call<TelegramMessageResult>("editMessageText", {
        chat_id: params.chatId,
        message_id: params.messageId,
        text: params.text,
        ...(params.parseMode ? { parse_mode: params.parseMode } : {}),
        ...(params.inlineKeyboard
          ? { reply_markup: { inline_keyboard: params.inlineKeyboard } }
          : {}),
      })
    },

    sendChatAction(params: {
      chatId: string | number
      action: "typing" | "upload_photo" | "record_voice"
      messageThreadId?: number
    }) {
      return call<boolean>("sendChatAction", {
        chat_id: params.chatId,
        action: params.action,
        ...(params.messageThreadId && params.messageThreadId > 0
          ? { message_thread_id: params.messageThreadId }
          : {}),
      })
    },

    getFile(fileId: string) {
      return call<TelegramFileResult>("getFile", { file_id: fileId })
    },

    async downloadFileBytes(filePath: string): Promise<Uint8Array> {
      if (!token) throw new Error("TELEGRAM_BOT_TOKEN is not configured.")
      const res = await fetchFn(`${baseUrl}/file/bot${token}/${filePath}`)
      if (!res.ok) {
        throw new Error(`Failed to download Telegram file (${res.status})`)
      }
      return new Uint8Array(await res.arrayBuffer())
    },

    answerCallbackQuery(params: {
      callbackQueryId: string
      text?: string
      showAlert?: boolean
    }) {
      return call<boolean>("answerCallbackQuery", {
        callback_query_id: params.callbackQueryId,
        ...(params.text ? { text: params.text } : {}),
        ...(params.showAlert ? { show_alert: params.showAlert } : {}),
      })
    },
  }
}

export type TelegramApiClient = ReturnType<typeof createTelegramApiClient>
