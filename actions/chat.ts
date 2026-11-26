"use server"

import { auth as clerkAuth } from "@clerk/nextjs/server"
import type { UIMessage } from "ai"
import { nanoid } from "nanoid"
import { logOperation } from "@/lib/logging"
import { defaultModelId } from "@/lib/ai/models"
import { ChatRequestError, chatErrorMessage } from "@/lib/ai/chat-error"
import { getChat } from "@/queries/chats"
import { getPaidAccessError } from "@/lib/billing"
import type { AccessFailure } from "@/lib/access-policy"
import { enqueueChatRun, type ChatRunJobData } from "@/lib/queue/chat-queue"
import type { Message } from "@/lib/ai/core/types"

async function requireChatOwner(chatId: string) {
  const { userId } = await clerkAuth()
  if (!userId) {
    throw new ChatRequestError("Sign in to continue.")
  }
  const chat =
    typeof chatId === "string" && chatId.trim() ? await getChat(chatId) : null
  if (!chat) {
    throw new ChatRequestError("Chat not found or you don't have access to it.")
  }
  return { userId, chat }
}

async function chatAction<T>(
  operation: () => Promise<T>
): Promise<{ data: T } | { error: string } | AccessFailure> {
  try {
    const denied = await getPaidAccessError()
    if (denied) return denied
    return { data: await operation() }
  } catch (error) {
    return { error: chatErrorMessage(error) }
  }
}

function resolveProviderFromModel(
  modelId: string
): ChatRunJobData["provider"] {
  if (modelId.startsWith("gemini") || modelId.startsWith("google/")) {
    return "gemini"
  }
  if (modelId.includes("/")) {
    return "openrouter"
  }
  return "openai"
}

export async function enqueueChatTurn({
  chatId,
  botId,
  modelId,
  messages,
  systemPrompt,
}: {
  chatId: string
  botId: string
  modelId?: string
  messages: Message[]
  systemPrompt?: string
}) {
  return logOperation("actions.chat.enqueueChatTurn", async () => {
    return chatAction(async () => {
      const { userId, chat } = await requireChatOwner(chatId)
      const resolvedModel = modelId ?? defaultModelId
      const runId = nanoid()
      await enqueueChatRun({
        runId,
        chatId,
        userId,
        botId,
        modelId: resolvedModel,
        provider: resolveProviderFromModel(resolvedModel),
        systemPrompt,
        messages,
        mode: chat.kind === "group" ? "group" : "direct",
        channel: "web",
      })
      return {
        runId,
        streamUrl: `/api/chats/${encodeURIComponent(chatId)}/stream?runId=${encodeURIComponent(runId)}`,
      }
    })
  })
}

export async function startChatSession({
  chatId,
  clientData,
}: {
  chatId: string
  clientData?: { modelId: string; botId?: string }
}) {
  return logOperation("actions.chat.startChatSession", async () => {
    return chatAction(async () => {
      await requireChatOwner(chatId)
      const modelId = clientData?.modelId ?? defaultModelId
      const runId = nanoid()
      return {
        sessionId: chatId,
        runId,
        modelId,
        publicAccessToken: `sse:${chatId}:${runId}`,
        streamUrl: `/api/chats/${encodeURIComponent(chatId)}/stream?runId=${encodeURIComponent(runId)}`,
      }
    })
  })
}

export async function mintChatAccessToken(chatId: string) {
  return logOperation("actions.chat.mintChatAccessToken", async () => {
    return chatAction(async () => {
      await requireChatOwner(chatId)
      return `sse:${chatId}`
    })
  })
}

export async function loadChatTranscript({ chatId }: { chatId: string }) {
  return logOperation("actions.chat.loadChatTranscript", async () => {
    return chatAction(async () => {
      await requireChatOwner(chatId)
      return { messages: [] as UIMessage[] }
    })
  })
}
