import assert from "node:assert/strict"
import test from "node:test"
import {
  completeTelegramPairing,
  hashTelegramPairToken,
  issueTelegramPairToken,
  TELEGRAM_PAIR_TTL_MS,
} from "../lib/telegram/pairing.ts"

function createMemoryDeps() {
  const tokens = new Map()
  const connections = new Map()
  return {
    tokens,
    connections,
    deps: {
      async saveToken(row) {
        tokens.set(row.tokenHash, row)
      },
      async findToken(tokenHash) {
        return tokens.get(tokenHash) ?? null
      },
      async deleteToken(tokenHash) {
        tokens.delete(tokenHash)
      },
      async upsertConnection(row) {
        connections.set(row.userId, row)
      },
    },
  }
}

test("issueTelegramPairToken stores only SHA-256 hash and generates valid deep link", async () => {
  const store = createMemoryDeps()
  const now = Date.now()
  const issued = await issueTelegramPairToken("user_1", {
    botUsername: "@my_teammate_bot",
    nowMs: now,
    deps: store.deps,
  })

  assert.ok(issued.deepLink.startsWith("https://t.me/my_teammate_bot?start="))
  assert.equal(issued.expiresAt.getTime(), now + TELEGRAM_PAIR_TTL_MS)
  assert.equal(store.tokens.has(issued.rawToken), false, "raw token must never be stored")
  assert.equal(store.tokens.has(hashTelegramPairToken(issued.rawToken)), true)
})

test("completeTelegramPairing enforces 5-minute TTL and single-use consumption", async () => {
  const store = createMemoryDeps()
  const t0 = 1_700_000_000_000
  const issued = await issueTelegramPairToken("user_2", {
    nowMs: t0,
    deps: store.deps,
  })

  // Succeeds before expiry
  const ok = await completeTelegramPairing(
    issued.rawToken,
    "tg_user_99",
    "tg_chat_99",
    { nowMs: t0 + 60_000, deps: store.deps }
  )
  assert.deepEqual(ok, { ok: true, userId: "user_2" })
  assert.equal(store.connections.get("user_2").telegramUserId, "tg_user_99")

  // Replaying the same token fails (single-use)
  const replay = await completeTelegramPairing(
    issued.rawToken,
    "tg_user_99",
    "tg_chat_99",
    { nowMs: t0 + 61_000, deps: store.deps }
  )
  assert.deepEqual(replay, { ok: false, reason: "invalid_token" })

  // Expired token is rejected
  const expiredToken = await issueTelegramPairToken("user_3", {
    nowMs: t0,
    deps: store.deps,
  })
  const expiredResult = await completeTelegramPairing(
    expiredToken.rawToken,
    "tg_user_100",
    "tg_chat_100",
    { nowMs: t0 + TELEGRAM_PAIR_TTL_MS + 1, deps: store.deps }
  )
  assert.deepEqual(expiredResult, { ok: false, reason: "expired_token" })
  assert.equal(store.connections.has("user_3"), false)
})
