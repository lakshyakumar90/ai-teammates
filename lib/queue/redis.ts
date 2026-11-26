import Redis, { type RedisOptions } from "ioredis"

export function getRedisUrl(): string {
  return process.env.REDIS_URL || "redis://127.0.0.1:6379"
}

export function createRedisConnection(overrides: RedisOptions = {}): Redis {
  return new Redis(getRedisUrl(), {
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
    ...overrides,
  })
}

let sharedClient: Redis | null = null

export function getRedisClient(): Redis {
  if (!sharedClient) {
    sharedClient = createRedisConnection()
  }
  return sharedClient
}

export async function closeSharedRedis(): Promise<void> {
  if (sharedClient) {
    const client = sharedClient
    sharedClient = null
    await client.quit().catch(() => client.disconnect())
  }
}

export function chatStreamKey(runId: string): string {
  return `chat:stream:${runId}`
}

export function activeChatRunKey(chatId: string): string {
  return `chat:active-run:${chatId}`
}
