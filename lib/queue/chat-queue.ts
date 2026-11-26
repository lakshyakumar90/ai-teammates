import { Queue } from "bullmq"
import type Redis from "ioredis"
import type { Message, StreamEvent } from "../ai/core/types"
import {
  activeChatRunKey,
  chatStreamKey,
  createRedisConnection,
  getRedisClient,
} from "./redis"

export const CHAT_RUNS_QUEUE = "chat-runs"
export const CHAT_STREAM_MAXLEN = 2000
export const CHAT_STREAM_TTL_SECONDS = 60 * 60 * 6 // 6 hours

export interface ChatRunJobData {
  runId: string
  chatId: string
  userId: string
  botId: string
  modelId: string
  provider: "openai" | "openrouter" | "gemini"
  systemPrompt?: string
  messages: Message[]
  mode?: "direct" | "group"
  channel: "web" | "telegram" | "schedule"
  telegramChatId?: string
  threadId?: number
  /** Present when resuming a run after human-in-the-loop approval */
  resumeApproval?: {
    approvalId: string
    approved: boolean
    toolCallId: string
    toolName: string
    toolArgs: Record<string, unknown>
  }
}

let chatQueueInstance: Queue<ChatRunJobData> | null = null

export function getChatQueue(): Queue<ChatRunJobData> {
  if (!chatQueueInstance) {
    chatQueueInstance = new Queue<ChatRunJobData>(CHAT_RUNS_QUEUE, {
      connection: createRedisConnection(),
      defaultJobOptions: {
        attempts: 2,
        backoff: { type: "exponential", delay: 2000 },
        removeOnComplete: { count: 200 },
        removeOnFail: { count: 200 },
      },
    })
  }
  return chatQueueInstance
}

export async function enqueueChatRun(
  data: ChatRunJobData,
  queue: Queue<ChatRunJobData> = getChatQueue(),
  redis: Redis = getRedisClient()
): Promise<string> {
  await redis.set(
    activeChatRunKey(data.chatId),
    data.runId,
    "EX",
    CHAT_STREAM_TTL_SECONDS
  )
  const job = await queue.add("chat-turn", data, {
    jobId: `run-${data.runId}`,
  })
  return job.id ?? data.runId
}

export async function appendStreamEvent(
  runId: string,
  event: StreamEvent,
  redis: Redis = getRedisClient()
): Promise<string> {
  const key = chatStreamKey(runId)
  const id = (await redis.xadd(
    key,
    "MAXLEN",
    "~",
    String(CHAT_STREAM_MAXLEN),
    "*",
    "event",
    JSON.stringify(event)
  )) as string
  await redis.expire(key, CHAT_STREAM_TTL_SECONDS)
  return id
}

export interface StreamRecord {
  id: string
  event: StreamEvent
}

export async function readStreamEvents(
  runId: string,
  lastId: string,
  options: { blockMs?: number; count?: number; redis?: Redis } = {}
): Promise<StreamRecord[]> {
  const redis = options.redis ?? getRedisClient()
  const key = chatStreamKey(runId)
  const count = options.count ?? 100

  let raw: unknown
  if (typeof options.blockMs === "number" && options.blockMs > 0) {
    raw = await redis.xread(
      "COUNT",
      String(count),
      "BLOCK",
      String(options.blockMs),
      "STREAMS",
      key,
      lastId
    )
  } else {
    raw = await redis.xread("COUNT", String(count), "STREAMS", key, lastId)
  }

  if (!Array.isArray(raw) || raw.length === 0) return []
  const records: StreamRecord[] = []

  for (const streamEntry of raw as Array<[string, Array<[string, string[]]>]>) {
    const entries = streamEntry[1]
    if (!Array.isArray(entries)) continue
    for (const [entryId, fields] of entries) {
      const eventIdx = fields.indexOf("event")
      if (eventIdx === -1 || !fields[eventIdx + 1]) continue
      try {
        const parsed = JSON.parse(fields[eventIdx + 1]) as StreamEvent
        records.push({ id: entryId, event: parsed })
      } catch {
        // Ignore malformed entries
      }
    }
  }

  return records
}
