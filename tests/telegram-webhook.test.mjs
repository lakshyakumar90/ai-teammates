import assert from "node:assert/strict"
import test from "node:test"
import { splitTelegramMessage } from "../lib/telegram/api.ts"
import { createTelegramStreamSink } from "../lib/telegram/stream-sink.ts"
import {
  handleTelegramUpdate,
  verifyTelegramSecretToken,
} from "../lib/telegram/webhook-handler.ts"

function createMockTelegramApi() {
  const calls = []
  let nextId = 100
  return {
    calls,
    api: {
      async sendMessage(params) {
        const id = ++nextId
        calls.push({ method: "sendMessage", params, messageId: id })
        return { message_id: id, chat: { id: params.chatId }, text: params.text }
      },
      async editMessageText(params) {
        calls.push({ method: "editMessageText", params })
        return { message_id: params.messageId, chat: { id: params.chatId }, text: params.text }
      },
      async sendChatAction(params) {
        calls.push({ method: "sendChatAction", params })
        return true
      },
      async getFile(fileId) {
        calls.push({ method: "getFile", fileId })
        return { file_id: fileId, file_unique_id: "u1", file_path: "photos/p1.jpg" }
      },
      async downloadFileBytes(filePath) {
        calls.push({ method: "downloadFileBytes", filePath })
        return new Uint8Array([0xff, 0xd8, 0xff])
      },
      async answerCallbackQuery(params) {
        calls.push({ method: "answerCallbackQuery", params })
        return true
      },
    },
  }
}

test("verifyTelegramSecretToken rejects missing or mismatched secret headers", () => {
  assert.equal(verifyTelegramSecretToken(null, "secret123"), false)
  assert.equal(verifyTelegramSecretToken("wrong", "secret123"), false)
  assert.equal(verifyTelegramSecretToken("secret123", "secret123"), true)
})

test("webhook handles /start pairing and Forum Topic routing with photo attachments", async () => {
  const mock = createMockTelegramApi()
  const enqueued = []
  const topicBindings = new Map()

  const startRes = await handleTelegramUpdate(
    {
      update_id: 1,
      message: {
        message_id: 1,
        from: { id: 555 },
        chat: { id: -100123, type: "supergroup" },
        text: "/start valid_token_abc",
      },
    },
    {
      api: mock.api,
      completePairing: async (token, tgUid) => {
        assert.equal(token, "valid_token_abc")
        assert.equal(tgUid, "555")
        return { ok: true, userId: "user_1" }
      },
    }
  )
  assert.equal(startRes.body.paired, true)

  const topicRes = await handleTelegramUpdate(
    {
      update_id: 2,
      message: {
        message_id: 2,
        message_thread_id: 42,
        from: { id: 555 },
        chat: { id: -100123, type: "supergroup" },
        caption: "Describe this screenshot",
        photo: [{ file_id: "photo_small", width: 90, height: 90 }, { file_id: "photo_hd", width: 1280, height: 720 }],
      },
    },
    {
      api: mock.api,
      findConnectionByTelegramUser: async () => ({
        userId: "user_1",
        telegramChatId: "-100123",
        defaultBotId: "bot_design",
      }),
      resolveTopicChatId: async (_uid, tgChat, threadId) => {
        const key = `${tgChat}:${threadId}`
        if (!topicBindings.has(key)) topicBindings.set(key, `chat_topic_${threadId}`)
        return topicBindings.get(key)
      },
      enqueueRun: async (job) => {
        enqueued.push(job)
        return job.runId
      },
    }
  )

  assert.equal(topicRes.body.enqueued, true)
  assert.equal(topicRes.body.chatId, "chat_topic_42")
  assert.equal(enqueued.length, 1)
  assert.equal(enqueued[0].channel, "telegram")
  assert.equal(enqueued[0].threadId, 42)
  assert.equal(enqueued[0].botId, "bot_design")
  assert.ok(Array.isArray(enqueued[0].messages[0].content))
  assert.equal(enqueued[0].messages[0].content[1].type, "image")
})

test("Telegram stream sink throttles edits to 1000ms and splits >4096-char outputs cleanly", async () => {
  const mock = createMockTelegramApi()
  let fakeNow = 10_000
  const sink = createTelegramStreamSink({
    api: mock.api,
    chatId: "999",
    threadId: 7,
    throttleMs: 1000,
    now: () => fakeNow,
  })

  await sink.init()
  // Rapid deltas within 1000ms should not trigger intermediate edits
  await sink.handleEvent({ type: "text_delta", text: "Part 1 " })
  fakeNow += 300
  await sink.handleEvent({ type: "text_delta", text: "Part 2 " })
  assert.equal(
    mock.calls.filter((c) => c.method === "editMessageText").length,
    0,
    "edits before 1000ms window must be throttled"
  )

  // After 1000ms, one edit is sent
  fakeNow += 800
  await sink.handleEvent({ type: "text_delta", text: "Part 3" })
  assert.equal(
    mock.calls.filter((c) => c.method === "editMessageText").length,
    1
  )

  // Test >4096 char splitting on final done event
  const longText = "A".repeat(4000) + "\n\n" + "B".repeat(500)
  const parts = splitTelegramMessage(longText, 4096)
  assert.equal(parts.length, 2)
  assert.ok(parts[0].length <= 4096)
  assert.ok(parts[1].length <= 4096)

  await sink.handleEvent({ type: "text_delta", text: "\n\n" + "X".repeat(4200) })
  await sink.handleEvent({ type: "done", finishReason: "stop" })

  const sentMessages = mock.calls.filter((c) => c.method === "sendMessage")
  assert.ok(
    sentMessages.length >= 2,
    "overflow chunk beyond 4096 chars must be sent as follow-up message"
  )
})
