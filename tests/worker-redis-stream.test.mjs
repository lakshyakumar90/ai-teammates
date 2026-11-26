import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { setTimeout as delay } from "node:timers/promises"
import test from "node:test"
import Redis from "ioredis"
import {
  appendStreamEvent,
  readStreamEvents,
} from "../lib/queue/chat-queue.ts"
import { processChatRunJob } from "../apps/worker/src/index.ts"

const TEST_REDIS_PORT = 16379

async function startLocalRedis() {
  const proc = spawn(
    "redis-server",
    ["--port", String(TEST_REDIS_PORT), "--save", "", "--appendonly", "no"],
    { stdio: "ignore" }
  )
  const client = new Redis({
    host: "127.0.0.1",
    port: TEST_REDIS_PORT,
    maxRetriesPerRequest: null,
  })
  for (let i = 0; i < 30; i++) {
    try {
      const pong = await client.ping()
      if (pong === "PONG") return { proc, client }
    } catch {
      await delay(100)
    }
  }
  proc.kill("SIGTERM")
  throw new Error("Could not start local redis-server for integration test")
}

test("BullMQ worker streams events to Redis Streams and supports Last-Event-ID reload replay", async () => {
  const { proc, client } = await startLocalRedis()
  const runId = `run_test_${Date.now()}`
  const persisted = []

  try {
    const mockAdapter = {
      provider: "openai",
      async *stream() {
        yield { type: "text_delta", text: "Hello " }
        yield { type: "text_delta", text: "from " }
        yield { type: "text_delta", text: "BullMQ!" }
        yield { type: "usage", usage: { inputTokens: 42, outputTokens: 12 } }
        yield { type: "done", finishReason: "stop" }
      },
    }

    await processChatRunJob(
      {
        runId,
        chatId: "chat_1",
        userId: "user_1",
        botId: "bot_1",
        modelId: "gpt-4o-mini",
        provider: "openai",
        messages: [{ role: "user", content: "Say hi" }],
        channel: "web",
      },
      {
        redis: client,
        resolveApiKey: async () => "sk-test-key",
        resolveAdapter: () => mockAdapter,
        persistRunMetrics: async (m) => {
          persisted.push(m)
        },
      }
    )

    // 1. Read first 2 events (simulating browser before reload)
    const firstBatch = await readStreamEvents(runId, "0-0", {
      redis: client,
      count: 2,
    })
    assert.equal(firstBatch.length, 2)
    assert.equal(firstBatch[0].event.text, "Hello ")
    assert.equal(firstBatch[1].event.text, "from ")

    // 2. Simulate browser refresh passing Last-Event-ID = firstBatch[1].id
    const replayBatch = await readStreamEvents(runId, firstBatch[1].id, {
      redis: client,
      count: 50,
    })
    assert.ok(replayBatch.length >= 2)
    assert.equal(replayBatch[0].event.text, "BullMQ!")
    assert.equal(replayBatch.at(-1).event.type, "done")

    // 3. Full replay from 0-0 reproduces complete response text
    const full = await readStreamEvents(runId, "0-0", {
      redis: client,
      count: 100,
    })
    const combined = full
      .filter((r) => r.event.type === "text_delta")
      .map((r) => r.event.text)
      .join("")
    assert.equal(combined, "Hello from BullMQ!")
    assert.equal(persisted.length, 1)
    assert.equal(persisted[0].complete, true)
    assert.equal(persisted[0].preview, "Hello from BullMQ!")

    // 4. Verify live blocking XREAD wakes up when a new event is appended
    const liveRunId = `run_live_${Date.now()}`
    const readerClient = new Redis({
      host: "127.0.0.1",
      port: TEST_REDIS_PORT,
      maxRetriesPerRequest: null,
    })
    const readPromise = readStreamEvents(liveRunId, "0-0", {
      redis: readerClient,
      blockMs: 2000,
    })
    await delay(100)
    await appendStreamEvent(
      liveRunId,
      { type: "text_delta", text: "live-chunk" },
      client
    )
    const liveEvents = await readPromise
    await readerClient.quit()
    assert.equal(liveEvents.length, 1)
    assert.equal(liveEvents[0].event.text, "live-chunk")
  } finally {
    await client.quit().catch(() => client.disconnect())
    proc.kill("SIGTERM")
  }
})
