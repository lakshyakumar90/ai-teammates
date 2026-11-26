import assert from "node:assert/strict"
import { randomBytes } from "node:crypto"
import test from "node:test"
import {
  decryptProviderKey,
  encryptProviderKey,
  getUserApiKeys,
} from "../lib/ai/user-api-keys.ts"

const TEST_KEY = randomBytes(32).toString("base64")

test("BYOK AES-GCM encryption round-trips and never exposes plaintext in ciphertext", () => {
  process.env.CONNECTION_ENCRYPTION_KEY = TEST_KEY
  const secret = "sk-live-super-secret-9876"
  const { encryptedKey, keyLast4 } = encryptProviderKey(
    secret,
    "user_123",
    "openai"
  )

  assert.equal(keyLast4, "9876")
  assert.equal(encryptedKey.includes(secret), false)
  assert.equal(encryptedKey.includes("super-secret"), false)
  assert.equal(
    decryptProviderKey(encryptedKey, "user_123", "openai"),
    secret
  )
})

test("BYOK decryption rejects ciphertext tampering and cross-user/provider replay", () => {
  process.env.CONNECTION_ENCRYPTION_KEY = TEST_KEY
  const { encryptedKey } = encryptProviderKey(
    "AIzaSyTestKey1234",
    "user_a",
    "gemini"
  )

  // Tamper ciphertext byte
  const parts = encryptedKey.split(".")
  const tamperedData = Buffer.from(parts[2], "base64url")
  tamperedData[0] ^= 0xff
  const tampered = [parts[0], parts[1], tamperedData.toString("base64url")].join(".")

  assert.throws(() => decryptProviderKey(tampered, "user_a", "gemini"))
  assert.throws(() => decryptProviderKey(encryptedKey, "user_b", "gemini"))
  assert.throws(() => decryptProviderKey(encryptedKey, "user_a", "openai"))
})

test("getUserApiKeys resolves from Postgres without calling Clerk Backend API", async () => {
  process.env.CONNECTION_ENCRYPTION_KEY = TEST_KEY
  const { encryptedKey } = encryptProviderKey(
    "sk-or-v1-abc1234",
    "user_pg",
    "openrouter"
  )
  let clerkCalled = false

  const keys = await getUserApiKeys("user_pg", {
    async readRows() {
      return [{ provider: "openrouter", encryptedKey }]
    },
    async writeRow() {
      throw new Error("should not write when already in Postgres")
    },
    async readLegacyClerkKeys() {
      clerkCalled = true
      return {}
    },
  })

  assert.equal(clerkCalled, false)
  assert.deepEqual(keys, { openrouter: "sk-or-v1-abc1234" })
})

test("getUserApiKeys falls back to Clerk metadata when Postgres is empty and backfills encrypted rows", async () => {
  process.env.CONNECTION_ENCRYPTION_KEY = TEST_KEY
  const backfilled = []
  let clerkCalls = 0
  const logged = []
  const origLog = console.log
  console.log = (...args) => logged.push(args.join(" "))

  try {
    const keys = await getUserApiKeys("user_legacy", {
      async readRows() {
        return []
      },
      async writeRow(userId, provider, encryptedKey, keyLast4) {
        backfilled.push({ userId, provider, encryptedKey, keyLast4 })
      },
      async readLegacyClerkKeys() {
        clerkCalls++
        return { gemini: "AIzaLegacySecret5678" }
      },
    })

    assert.equal(clerkCalls, 1)
    assert.deepEqual(keys, { gemini: "AIzaLegacySecret5678" })
    assert.equal(backfilled.length, 1)
    assert.equal(backfilled[0].keyLast4, "5678")
    assert.equal(
      backfilled[0].encryptedKey.includes("AIzaLegacySecret5678"),
      false
    )
    assert.equal(
      decryptProviderKey(backfilled[0].encryptedKey, "user_legacy", "gemini"),
      "AIzaLegacySecret5678"
    )
    assert.equal(
      logged.join("\n").includes("AIzaLegacySecret5678"),
      false,
      "must never log plaintext keys"
    )
  } finally {
    console.log = origLog
  }
})
