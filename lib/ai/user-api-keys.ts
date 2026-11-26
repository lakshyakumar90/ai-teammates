// Shared by the Next.js server and worker. Never import into client UI.
import { createClerkClient } from "@clerk/backend"
import { and, eq } from "drizzle-orm"
import type { ApiKeyProvider } from "../api-key-schema"
import { decryptConnection, encryptConnection } from "../connection-crypto"
import { db } from "../db/client"
import { userProviderKeys } from "../db/schema"

const PROVIDERS = ["gemini", "openrouter", "openai"] as const

function keyAad(userId: string, provider: ApiKeyProvider): string {
  return `byok:${userId}:${provider}`
}

export function extractKeyLast4(apiKey: string): string {
  const trimmed = apiKey.trim()
  return trimmed.slice(-4)
}

export function encryptProviderKey(
  apiKey: string,
  userId: string,
  provider: ApiKeyProvider
): { encryptedKey: string; keyLast4: string } {
  const trimmed = apiKey.trim()
  return {
    encryptedKey: encryptConnection(
      { key: trimmed },
      keyAad(userId, provider)
    ),
    keyLast4: extractKeyLast4(trimmed),
  }
}

export function decryptProviderKey(
  encryptedKey: string,
  userId: string,
  provider: ApiKeyProvider
): string {
  const payload = decryptConnection<{ key: string }>(
    encryptedKey,
    keyAad(userId, provider)
  )
  if (!payload || typeof payload.key !== "string" || !payload.key.trim()) {
    throw new Error("Decrypted provider key payload is invalid")
  }
  return payload.key
}

export function apiKeyClient() {
  return createClerkClient({ secretKey: process.env.CLERK_SECRET_KEY })
}

export async function saveUserProviderKey(
  userId: string,
  provider: ApiKeyProvider,
  apiKey: string
) {
  const { encryptedKey, keyLast4 } = encryptProviderKey(
    apiKey,
    userId,
    provider
  )
  const now = new Date()
  await db
    .insert(userProviderKeys)
    .values({
      userId,
      provider,
      encryptedKey,
      keyLast4,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [userProviderKeys.userId, userProviderKeys.provider],
      set: {
        encryptedKey,
        keyLast4,
        updatedAt: now,
      },
    })
}

export async function removeUserProviderKey(
  userId: string,
  provider: ApiKeyProvider
) {
  await db
    .delete(userProviderKeys)
    .where(
      and(
        eq(userProviderKeys.userId, userId),
        eq(userProviderKeys.provider, provider)
      )
    )

  // Best-effort cleanup of legacy Clerk privateMetadata so fallback cannot resurrect deleted keys.
  if (process.env.CLERK_SECRET_KEY) {
    try {
      await apiKeyClient().users.updateUserMetadata(userId, {
        privateMetadata: { providerApiKeys: { [provider]: null } },
      })
    } catch {
      // Ignore Clerk cleanup errors once Postgres row is deleted.
    }
  }
}

export interface UserApiKeyStoreDeps {
  readRows: (
    userId: string
  ) => Promise<Array<{ provider: string; encryptedKey: string }>>
  writeRow: (
    userId: string,
    provider: ApiKeyProvider,
    encryptedKey: string,
    keyLast4: string
  ) => Promise<void>
  readLegacyClerkKeys: (
    userId: string
  ) => Promise<Partial<Record<ApiKeyProvider, string>>>
}

const defaultDeps: UserApiKeyStoreDeps = {
  async readRows(userId) {
    return db
      .select({
        provider: userProviderKeys.provider,
        encryptedKey: userProviderKeys.encryptedKey,
      })
      .from(userProviderKeys)
      .where(eq(userProviderKeys.userId, userId))
  },
  async writeRow(userId, provider, encryptedKey, keyLast4) {
    const now = new Date()
    await db
      .insert(userProviderKeys)
      .values({ userId, provider, encryptedKey, keyLast4, updatedAt: now })
      .onConflictDoUpdate({
        target: [userProviderKeys.userId, userProviderKeys.provider],
        set: { encryptedKey, keyLast4, updatedAt: now },
      })
  },
  async readLegacyClerkKeys(userId) {
    if (!process.env.CLERK_SECRET_KEY) return {}
    const user = await apiKeyClient().users.getUser(userId)
    const stored = user.privateMetadata.providerApiKeys
    const keys: Partial<Record<ApiKeyProvider, string>> = {}
    if (stored && typeof stored === "object") {
      for (const provider of PROVIDERS) {
        const key = (stored as Record<string, unknown>)[provider]
        if (typeof key === "string" && key.trim()) keys[provider] = key.trim()
      }
    }
    return keys
  },
}

export async function getUserApiKeys(
  userId: string,
  deps: UserApiKeyStoreDeps = defaultDeps
): Promise<Partial<Record<ApiKeyProvider, string>>> {
  const rows = await deps.readRows(userId)
  const keys: Partial<Record<ApiKeyProvider, string>> = {}

  if (rows.length > 0) {
    for (const row of rows) {
      if ((PROVIDERS as readonly string[]).includes(row.provider)) {
        const provider = row.provider as ApiKeyProvider
        keys[provider] = decryptProviderKey(row.encryptedKey, userId, provider)
      }
    }
    return keys
  }

  // Temporary fallback to Clerk privateMetadata for existing users, backfilling into Postgres.
  const legacyKeys = await deps.readLegacyClerkKeys(userId)
  for (const provider of PROVIDERS) {
    const rawKey = legacyKeys[provider]
    if (typeof rawKey === "string" && rawKey.trim()) {
      const trimmed = rawKey.trim()
      keys[provider] = trimmed
      try {
        const { encryptedKey, keyLast4 } = encryptProviderKey(
          trimmed,
          userId,
          provider
        )
        await deps.writeRow(userId, provider, encryptedKey, keyLast4)
      } catch {
        // Never fail the hot read path if background backfill cannot write.
      }
    }
  }

  return keys
}
