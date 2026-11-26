import { timingSafeEqual } from "node:crypto"
import { and, eq } from "drizzle-orm"
import { nanoid } from "nanoid"
import type { ContentPart, Message } from "../ai/core/types"
import { defaultModelId } from "../ai/models"
import { getUserApiKeys } from "../ai/user-api-keys"
import { db } from "../db/client"
import {
  bots,
  chats,
  telegramConnections,
  telegramTopicBindings,
} from "../db/schema"
import { enqueueChatRun, type ChatRunJobData } from "../queue/chat-queue"
import { createTelegramApiClient, type TelegramApiClient } from "./api"
import { completeTelegramPairing } from "./pairing"
import { resolveApprovalDecision } from "./approvals"

export interface TelegramUpdate {
  update_id: number
  message?: {
    message_id: number
    message_thread_id?: number
    from?: { id: number; username?: string; first_name?: string }
    chat: { id: number; type: string }
    text?: string
    caption?: string
    voice?: { file_id: string; mime_type?: string; duration?: number }
    photo?: Array<{ file_id: string; width: number; height: number }>
  }
  callback_query?: {
    id: string
    from: { id: number }
    data?: string
    message?: {
      message_id: number
      message_thread_id?: number
      chat: { id: number }
    }
  }
}

export function verifyTelegramSecretToken(
  receivedHeader: string | null,
  expectedSecret: string | undefined = process.env.TELEGRAM_WEBHOOK_SECRET
): boolean {
  if (!receivedHeader || !expectedSecret) return false
  const a = Buffer.from(receivedHeader, "utf8")
  const b = Buffer.from(expectedSecret, "utf8")
  if (a.length !== b.length) return false
  return timingSafeEqual(a, b)
}

export async function transcribeTelegramVoice(params: {
  audioBytes: Uint8Array
  mimeType: string
  openaiApiKey?: string
  geminiApiKey?: string
  fetchImpl?: typeof fetch
}): Promise<string> {
  const fetchFn = params.fetchImpl ?? fetch

  if (params.openaiApiKey) {
    const form = new FormData()
    const blob = new Blob([Buffer.from(params.audioBytes)], {
      type: params.mimeType || "audio/ogg",
    })
    form.append("file", blob, "voice.ogg")
    form.append("model", "whisper-1")
    const res = await fetchFn(
      "https://api.openai.com/v1/audio/transcriptions",
      {
        method: "POST",
        headers: { Authorization: `Bearer ${params.openaiApiKey}` },
        body: form,
      }
    )
    if (res.ok) {
      const data = (await res.json()) as { text?: string }
      if (data.text) return data.text
    }
  }

  if (params.geminiApiKey) {
    const res = await fetchFn(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": params.geminiApiKey,
        },
        body: JSON.stringify({
          contents: [
            {
              role: "user",
              parts: [
                {
                  text: "Transcribe this voice note accurately. Return only the transcription.",
                },
                {
                  inlineData: {
                    mimeType: params.mimeType || "audio/ogg",
                    data: Buffer.from(params.audioBytes).toString("base64"),
                  },
                },
              ],
            },
          ],
        }),
      }
    )
    if (res.ok) {
      const data = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>
      }
      const text = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim()
      if (text) return text
    }
  }

  return "[Voice message received — add an OpenAI or Gemini API key to enable automatic transcription.]"
}

export interface TelegramWebhookDeps {
  api?: TelegramApiClient
  completePairing?: typeof completeTelegramPairing
  findConnectionByTelegramUser?: (telegramUserId: string) => Promise<{
    userId: string
    telegramChatId: string
    defaultBotId: string | null
  } | null>
  listUserBots?: (
    userId: string
  ) => Promise<Array<{ id: string; name: string; job: string }>>
  setDefaultBot?: (userId: string, botId: string) => Promise<void>
  resolveTopicChatId?: (
    userId: string,
    telegramChatId: string,
    threadId: number,
    forceNew?: boolean
  ) => Promise<string>
  enqueueRun?: (job: ChatRunJobData) => Promise<string>
  getUserKeys?: typeof getUserApiKeys
  onCallbackQuery?: (
    query: NonNullable<TelegramUpdate["callback_query"]>,
    api: TelegramApiClient
  ) => Promise<void>
}

async function defaultResolveTopicChatId(
  userId: string,
  telegramChatId: string,
  threadId: number,
  forceNew = false
): Promise<string> {
  if (!forceNew) {
    const [existing] = await db
      .select()
      .from(telegramTopicBindings)
      .where(
        and(
          eq(telegramTopicBindings.telegramChatId, telegramChatId),
          eq(telegramTopicBindings.threadId, threadId)
        )
      )
      .limit(1)
    if (existing) return existing.chatId
  }

  const newChatId = nanoid()
  await db.insert(chats).values({
    id: newChatId,
    userId,
    kind: "direct",
    name:
      threadId > 0 ? `Telegram Topic #${threadId}` : "Telegram Direct Chat",
  })
  await db
    .insert(telegramTopicBindings)
    .values({
      telegramChatId,
      threadId,
      chatId: newChatId,
    })
    .onConflictDoUpdate({
      target: [
        telegramTopicBindings.telegramChatId,
        telegramTopicBindings.threadId,
      ],
      set: { chatId: newChatId },
    })
  return newChatId
}

export async function handleTelegramUpdate(
  update: TelegramUpdate,
  deps: TelegramWebhookDeps = {}
): Promise<{ status: number; body: Record<string, unknown> }> {
  const api = deps.api ?? createTelegramApiClient()

  if (update.callback_query) {
    if (deps.onCallbackQuery) {
      await deps.onCallbackQuery(update.callback_query, api)
    } else {
      const rawData = update.callback_query.data ?? ""
      const match = /^(approve|reject):(.+)$/.exec(rawData)
      if (match) {
        const decision = match[1] === "approve" ? "approved" : "rejected"
        const approvalId = match[2]
        const resolved = await resolveApprovalDecision({
          approvalId,
          decision,
          telegramChatId: update.callback_query.message
            ? String(update.callback_query.message.chat.id)
            : undefined,
          threadId: update.callback_query.message?.message_thread_id,
        })
        await api.answerCallbackQuery({
          callbackQueryId: update.callback_query.id,
          text: resolved.ok
            ? `Tool execution ${decision}. Resuming teammate...`
            : "This approval request has already been handled or expired.",
        })
        if (update.callback_query.message) {
          await api.editMessageText({
            chatId: update.callback_query.message.chat.id,
            messageId: update.callback_query.message.message_id,
            text: resolved.ok
              ? `Decision recorded: *${decision.toUpperCase()}* (run resuming)`
              : "Approval request expired or already resolved.",
            parseMode: "Markdown",
          }).catch(() => undefined)
        }
      } else {
        await api.answerCallbackQuery({
          callbackQueryId: update.callback_query.id,
          text: "Action received.",
        })
      }
    }
    return { status: 200, body: { ok: true, handled: "callback_query" } }
  }

  const msg = update.message
  if (!msg || !msg.from) {
    return { status: 200, body: { ok: true, ignored: true } }
  }

  const telegramUserId = String(msg.from.id)
  const telegramChatId = String(msg.chat.id)
  const threadId = msg.message_thread_id ?? 0
  const text = (msg.text ?? msg.caption ?? "").trim()

  // 1. Handle /start <token> account pairing
  if (text.startsWith("/start")) {
    const token = text.replace(/^\/start\s*/, "").trim()
    if (!token) {
      await api.sendMessage({
        chatId: telegramChatId,
        messageThreadId: threadId,
        text: "Welcome to AI Teammates! Open /profile in the web app to generate a one-time pairing link.",
      })
      return { status: 200, body: { ok: true, handled: "start_help" } }
    }

    const result = await (deps.completePairing ?? completeTelegramPairing)(
      token,
      telegramUserId,
      telegramChatId
    )
    if (!result.ok) {
      await api.sendMessage({
        chatId: telegramChatId,
        messageThreadId: threadId,
        text:
          result.reason === "expired_token"
            ? "This pairing link has expired. Generate a fresh link on /profile."
            : "Invalid pairing token. Generate a fresh link on /profile.",
      })
      return { status: 200, body: { ok: true, paired: false, reason: result.reason } }
    }

    await api.sendMessage({
      chatId: telegramChatId,
      messageThreadId: threadId,
      text: "Your Telegram account is now paired with AI Teammates! Send a message, voice note, or image, or use /bots and /new.",
    })
    return { status: 200, body: { ok: true, paired: true, userId: result.userId } }
  }

  // 2. Look up paired user
  const findConn =
    deps.findConnectionByTelegramUser ??
    (async (tgUid: string) => {
      const [row] = await db
        .select()
        .from(telegramConnections)
        .where(eq(telegramConnections.telegramUserId, tgUid))
        .limit(1)
      return row ?? null
    })

  const conn = await findConn(telegramUserId)
  if (!conn) {
    await api.sendMessage({
      chatId: telegramChatId,
      messageThreadId: threadId,
      text: "Your Telegram account is not linked yet. Generate a pairing link in AI Teammates -> Profile.",
    })
    return { status: 200, body: { ok: true, unpaired: true } }
  }

  // 3. Handle /new (reset Forum Topic thread)
  if (text === "/new") {
    const resolveChat = deps.resolveTopicChatId ?? defaultResolveTopicChatId
    const newChatId = await resolveChat(
      conn.userId,
      telegramChatId,
      threadId,
      true
    )
    await api.sendMessage({
      chatId: telegramChatId,
      messageThreadId: threadId,
      text: "Started a fresh conversation thread for this topic.",
    })
    return { status: 200, body: { ok: true, handled: "new", chatId: newChatId } }
  }

  // 4. Handle /bots [botId] (list or switch active bot)
  if (text.startsWith("/bots")) {
    const listBots =
      deps.listUserBots ??
      (async (uid: string) =>
        db
          .select({ id: bots.id, name: bots.name, job: bots.job })
          .from(bots)
          .where(eq(bots.userId, uid)))
    const userBots = await listBots(conn.userId)
    const targetArg = text.replace(/^\/bots\s*/, "").trim()

    if (targetArg) {
      const matched = userBots.find(
        (b) =>
          b.id === targetArg ||
          b.name.toLowerCase() === targetArg.toLowerCase()
      )
      if (!matched) {
        await api.sendMessage({
          chatId: telegramChatId,
          messageThreadId: threadId,
          text: `Bot "${targetArg}" not found. Run /bots to list available teammates.`,
        })
        return { status: 200, body: { ok: true, handled: "bots_not_found" } }
      }
      const setBot =
        deps.setDefaultBot ??
        (async (uid: string, botId: string) => {
          await db
            .update(telegramConnections)
            .set({ defaultBotId: botId })
            .where(eq(telegramConnections.userId, uid))
        })
      await setBot(conn.userId, matched.id)
      await api.sendMessage({
        chatId: telegramChatId,
        messageThreadId: threadId,
        text: `Switched active teammate to ${matched.name} (${matched.job}).`,
      })
      return { status: 200, body: { ok: true, handled: "bot_switched", botId: matched.id } }
    }

    const summary =
      userBots.length === 0
        ? "No teammates created yet. Create one in the AI Teammates dashboard."
        : "Your teammates:\n" +
          userBots
            .map(
              (b) =>
                `- ${b.name} (${b.job}) — switch with /bots ${b.id}`
            )
            .join("\n")
    await api.sendMessage({
      chatId: telegramChatId,
      messageThreadId: threadId,
      text: summary,
    })
    return { status: 200, body: { ok: true, handled: "bots_list" } }
  }

  // 5. Build user message content (text, voice transcription, and/or photo attachment)
  const parts: ContentPart[] = []
  let resolvedText = text

  if (msg.voice) {
    const fileInfo = await api.getFile(msg.voice.file_id)
    if (fileInfo.file_path) {
      const audioBytes = await api.downloadFileBytes(fileInfo.file_path)
      const userKeys = await (deps.getUserKeys ?? getUserApiKeys)(conn.userId)
      const transcript = await transcribeTelegramVoice({
        audioBytes,
        mimeType: msg.voice.mime_type ?? "audio/ogg",
        openaiApiKey: userKeys.openai,
        geminiApiKey: userKeys.gemini,
      })
      resolvedText = resolvedText
        ? `${resolvedText}\n\n[Voice transcript]: ${transcript}`
        : transcript
    }
  }

  if (resolvedText) {
    parts.push({ type: "text", text: resolvedText })
  }

  if (msg.photo && msg.photo.length > 0) {
    const largest = msg.photo[msg.photo.length - 1]
    const fileInfo = await api.getFile(largest.file_id)
    if (fileInfo.file_path) {
      const imgBytes = await api.downloadFileBytes(fileInfo.file_path)
      parts.push({
        type: "image",
        mimeType: "image/jpeg",
        data: Buffer.from(imgBytes).toString("base64"),
      })
    }
  }

  if (parts.length === 0) {
    return { status: 200, body: { ok: true, empty: true } }
  }

  const resolveChat = deps.resolveTopicChatId ?? defaultResolveTopicChatId
  const chatId = await resolveChat(conn.userId, telegramChatId, threadId, false)
  const runId = nanoid()
  const message: Message = {
    role: "user",
    content: parts.length === 1 && parts[0].type === "text" ? parts[0].text : parts,
  }

  const enqueue = deps.enqueueRun ?? enqueueChatRun
  await enqueue({
    runId,
    chatId,
    userId: conn.userId,
    botId: conn.defaultBotId ?? "default",
    modelId: defaultModelId,
    provider: defaultModelId.startsWith("gemini") ? "gemini" : "openai",
    messages: [message],
    channel: "telegram",
    telegramChatId,
    threadId,
  })

  return {
    status: 200,
    body: { ok: true, enqueued: true, runId, chatId, threadId },
  }
}
