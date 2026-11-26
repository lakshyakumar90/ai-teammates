import { Worker, type Job } from "bullmq"
import type Redis from "ioredis"
import { eq } from "drizzle-orm"
import { runAgentLoop, type ExecutableTool } from "../../../lib/ai/core/agent-loop"
import { geminiAdapter } from "../../../lib/ai/core/providers/gemini"
import { openaiAdapter, openrouterAdapter } from "../../../lib/ai/core/providers/openai"
import type { LLMProviderAdapter, StreamEvent } from "../../../lib/ai/core/types"
import { getUserApiKeys } from "../../../lib/ai/user-api-keys"
import { discoverBotMcpTools } from "../../../lib/mcp/client"
import { startBridgeRelayServer } from "../../../lib/bridge/relay"
import { db } from "../../../lib/db/client"
import { chats, workerRuns } from "../../../lib/db/schema"
import { ensureUsagePeriod } from "../../../lib/usage"
import {
  appendStreamEvent,
  CHAT_RUNS_QUEUE,
  type ChatRunJobData,
} from "../../../lib/queue/chat-queue"
import { createRedisConnection } from "../../../lib/queue/redis"
import { createTelegramApiClient } from "../../../lib/telegram/api"
import { createTelegramStreamSink } from "../../../lib/telegram/stream-sink"
import { createPendingApproval } from "../../../lib/telegram/approvals"
import {
  SCHEDULED_BRIEFINGS_QUEUE,
  type ScheduledBriefingJobData,
} from "../../../lib/queue/schedule-queue"
import { enqueueChatRun } from "../../../lib/queue/chat-queue"
import { telegramConnections } from "../../../lib/db/schema"
import { defaultModelId } from "../../../lib/ai/models"
import { nanoid } from "nanoid"
import {
  registerSandboxRecoveryCron,
  SANDBOX_LEASES_QUEUE,
  type SandboxLeaseJobData,
} from "../../../lib/queue/sandbox-queue"
import {
  recoverExpiredSandboxLeases,
  stopLease,
} from "../../../lib/sandbox-usage"

export function selectProviderAdapter(
  provider: ChatRunJobData["provider"]
): LLMProviderAdapter {
  switch (provider) {
    case "gemini":
      return geminiAdapter
    case "openrouter":
      return openrouterAdapter
    case "openai":
    default:
      return openaiAdapter
  }
}

export interface ProcessChatRunDeps {
  redis: Redis
  resolveApiKey?: (
    userId: string,
    provider: ChatRunJobData["provider"]
  ) => Promise<string>
  resolveAdapter?: (provider: ChatRunJobData["provider"]) => LLMProviderAdapter
  resolveTools?: (
    data: ChatRunJobData
  ) => Promise<Record<string, ExecutableTool<any>>> // eslint-disable-line @typescript-eslint/no-explicit-any
  persistRunMetrics?: (params: {
    runId: string
    chatId: string
    userId: string
    durationMs: number
    preview: string
    complete: boolean
  }) => Promise<void>
  onStreamEvent?: (event: StreamEvent, data: ChatRunJobData) => Promise<void> | void
}

async function defaultPersistRunMetrics(params: {
  runId: string
  chatId: string
  userId: string
  durationMs: number
  preview: string
  complete: boolean
}) {
  try {
    const period = await ensureUsagePeriod(params.userId)
    await db
      .insert(workerRuns)
      .values({
        id: params.runId,
        userId: params.userId,
        periodId: period.id,
        taskId: CHAT_RUNS_QUEUE,
        costMicros: 0,
        durationMs: params.durationMs,
        complete: params.complete,
        syncedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: workerRuns.id,
        set: {
          durationMs: params.durationMs,
          complete: params.complete,
          syncedAt: new Date(),
        },
      })

    if (params.preview) {
      await db
        .update(chats)
        .set({
          lastMessagePreview: params.preview.slice(0, 180),
          lastMessageAt: new Date(),
        })
        .where(eq(chats.id, params.chatId))
    }
  } catch (err) {
    console.error("[worker] failed to persist run metrics:", err)
  }
}

export async function processChatRunJob(
  data: ChatRunJobData,
  deps: ProcessChatRunDeps
) {
  const startedAt = Date.now()
  const resolveApiKey =
    deps.resolveApiKey ??
    (async (userId, provider) => {
      const keys = await getUserApiKeys(userId)
      const key = keys[provider]
      if (!key) {
        throw new Error(
          `No saved ${provider} API key found. Add one in API keys settings.`
        )
      }
      return key
    })
  const adapter = (deps.resolveAdapter ?? selectProviderAdapter)(data.provider)
  const tools = deps.resolveTools
    ? await deps.resolveTools(data)
    : await discoverBotMcpTools(data.botId).catch(() => ({}))
  const telegramSink =
    data.channel === "telegram" && data.telegramChatId && process.env.TELEGRAM_BOT_TOKEN
      ? createTelegramStreamSink({
          api: createTelegramApiClient(),
          chatId: data.telegramChatId,
          threadId: data.threadId,
        })
      : null

  try {
    if (telegramSink) await telegramSink.init()
    const apiKey = await resolveApiKey(data.userId, data.provider)
    const result = await runAgentLoop({
      provider: adapter,
      apiKey,
      model: data.modelId,
      systemPrompt:
        data.systemPrompt ??
        "You are an AI Teammate helping the user accomplish tasks clearly and concisely.",
      messages: data.messages,
      tools,
      mode: data.mode ?? "direct",
      activeBotId: data.botId,
      promptCacheKey: `bot:${data.botId}:${data.mode ?? "direct"}`,
      onApprovalRequired: async (payload) =>
        createPendingApproval({
          runId: data.runId,
          userId: data.userId,
          chatId: data.chatId,
          botId: data.botId,
          toolCallId: payload.toolCallId,
          toolName: payload.toolName,
          args: payload.args,
          messages: payload.messages,
        }),
      onEvent: async (event) => {
        await appendStreamEvent(data.runId, event, deps.redis)
        if (telegramSink) await telegramSink.handleEvent(event)
        if (deps.onStreamEvent) {
          await deps.onStreamEvent(event, data)
        }
      },
    })

    const durationMs = Date.now() - startedAt
    const persist = deps.persistRunMetrics ?? defaultPersistRunMetrics
    await persist({
      runId: data.runId,
      chatId: data.chatId,
      userId: data.userId,
      durationMs,
      preview: result.finalText,
      complete: result.finishReason !== "approval_paused",
    })

    return result
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Worker failed to complete chat turn."
    const errorEvent: StreamEvent = {
      type: "error",
      message,
      retryable: false,
    }
    await appendStreamEvent(data.runId, errorEvent, deps.redis)
    if (deps.onStreamEvent) {
      await deps.onStreamEvent(errorEvent, data)
    }
    throw err
  }
}

export function startChatWorker() {
  const redis = createRedisConnection()
  const worker = new Worker<ChatRunJobData>(
    CHAT_RUNS_QUEUE,
    async (job: Job<ChatRunJobData>) => {
      return processChatRunJob(job.data, { redis })
    },
    {
      connection: createRedisConnection(),
      concurrency: Number(process.env.WORKER_CONCURRENCY || 5),
    }
  )

  worker.on("completed", (job) => {
    console.info(`[worker] chat run completed: ${job.data.runId}`)
  })
  worker.on("failed", (job, err) => {
    console.error(
      `[worker] chat run failed: ${job?.data?.runId ?? "unknown"}`,
      err.message
    )
  })

  return { worker, redis }
}

export function startSandboxWorker() {
  const worker = new Worker<SandboxLeaseJobData>(
    SANDBOX_LEASES_QUEUE,
    async (job: Job<SandboxLeaseJobData>) => {
      if (job.data.kind === "stop-lease") {
        await stopLease(job.data.userId, job.data.leaseId)
        return { stopped: true, leaseId: job.data.leaseId }
      }
      const recovered = await recoverExpiredSandboxLeases()
      return { recovered }
    },
    {
      connection: createRedisConnection(),
      concurrency: 4,
    }
  )

  worker.on("failed", (job, err) => {
    console.error(`[worker] sandbox job failed: ${job?.name ?? "unknown"}`, err.message)
  })

  return worker
}

export function startScheduledBriefingsWorker() {
  const worker = new Worker<ScheduledBriefingJobData>(
    SCHEDULED_BRIEFINGS_QUEUE,
    async (job: Job<ScheduledBriefingJobData>) => {
      const { userId, botId, prompt, channel } = job.data
      let telegramChatId: string | undefined
      if (channel === "telegram") {
        const [conn] = await db
          .select()
          .from(telegramConnections)
          .where(eq(telegramConnections.userId, userId))
          .limit(1)
        telegramChatId = conn?.telegramChatId
      }
      const runId = nanoid()
      await enqueueChatRun({
        runId,
        chatId: `schedule-${job.data.scheduleId}`,
        userId,
        botId,
        modelId: defaultModelId,
        provider: defaultModelId.startsWith("gemini") ? "gemini" : "openai",
        messages: [{ role: "user", content: prompt }],
        channel: telegramChatId ? "telegram" : "schedule",
        telegramChatId,
      })
      return { enqueuedRunId: runId }
    },
    { connection: createRedisConnection(), concurrency: 3 }
  )
  return worker
}

if (
  process.argv[1] &&
  process.argv[1].endsWith("apps/worker/src/index.ts") &&
  process.env.NODE_ENV !== "test"
) {
  const { worker } = startChatWorker()
  const sandboxWorker = startSandboxWorker()
  const briefingsWorker = startScheduledBriefingsWorker()
  void startBridgeRelayServer()
    .then((relay) => console.info(`[worker] bridge WS relay listening on :${relay.port}`))
    .catch((err) => console.error("[worker] bridge relay failed:", err))
  void registerSandboxRecoveryCron().catch((err) =>
    console.error("[worker] failed to register sandbox recovery cron:", err)
  )
  console.info("[worker] BullMQ chat-runs & sandbox-leases workers started")

  const shutdown = async () => {
    await Promise.all([worker.close(), sandboxWorker.close(), briefingsWorker.close()])
    process.exit(0)
  }
  process.on("SIGINT", shutdown)
  process.on("SIGTERM", shutdown)
}
