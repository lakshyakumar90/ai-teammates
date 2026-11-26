import { createHash, randomBytes } from "node:crypto"
import { eq } from "drizzle-orm"
import { db } from "../db/client"
import { telegramConnections, telegramPairTokens } from "../db/schema"

export const TELEGRAM_PAIR_TTL_MS = 5 * 60 * 1000 // 5 minutes

export function hashTelegramPairToken(rawToken: string): string {
  return createHash("sha256").update(rawToken.trim()).digest("hex")
}

export function buildTelegramDeepLink(
  rawToken: string,
  botUsername = process.env.TELEGRAM_BOT_USERNAME || "ai_teammates_bot"
): string {
  const cleanBot = botUsername.replace(/^@/, "").trim() || "ai_teammates_bot"
  return `https://t.me/${cleanBot}?start=${encodeURIComponent(rawToken)}`
}

export function isPairTokenExpired(
  expiresAt: Date,
  nowMs: number = Date.now()
): boolean {
  return expiresAt.getTime() <= nowMs
}

export interface TelegramPairStoreDeps {
  saveToken: (row: {
    tokenHash: string
    userId: string
    expiresAt: Date
  }) => Promise<void>
  findToken: (tokenHash: string) => Promise<{
    tokenHash: string
    userId: string
    expiresAt: Date
  } | null>
  deleteToken: (tokenHash: string) => Promise<void>
  upsertConnection: (row: {
    userId: string
    telegramUserId: string
    telegramChatId: string
  }) => Promise<void>
}

const defaultDeps: TelegramPairStoreDeps = {
  async saveToken(row) {
    await db.insert(telegramPairTokens).values(row)
  },
  async findToken(tokenHash) {
    const [row] = await db
      .select()
      .from(telegramPairTokens)
      .where(eq(telegramPairTokens.tokenHash, tokenHash))
      .limit(1)
    return row ?? null
  },
  async deleteToken(tokenHash) {
    await db
      .delete(telegramPairTokens)
      .where(eq(telegramPairTokens.tokenHash, tokenHash))
  },
  async upsertConnection(row) {
    const now = new Date()
    await db
      .insert(telegramConnections)
      .values({
        userId: row.userId,
        telegramUserId: row.telegramUserId,
        telegramChatId: row.telegramChatId,
        pairedAt: now,
      })
      .onConflictDoUpdate({
        target: telegramConnections.userId,
        set: {
          telegramUserId: row.telegramUserId,
          telegramChatId: row.telegramChatId,
          pairedAt: now,
        },
      })
  },
}

export async function issueTelegramPairToken(
  userId: string,
  options: {
    botUsername?: string
    ttlMs?: number
    nowMs?: number
    deps?: TelegramPairStoreDeps
  } = {}
) {
  const deps = options.deps ?? defaultDeps
  const nowMs = options.nowMs ?? Date.now()
  const ttlMs = options.ttlMs ?? TELEGRAM_PAIR_TTL_MS
  const rawToken = randomBytes(24).toString("base64url")
  const tokenHash = hashTelegramPairToken(rawToken)
  const expiresAt = new Date(nowMs + ttlMs)

  await deps.saveToken({ tokenHash, userId, expiresAt })

  return {
    rawToken,
    tokenHash,
    deepLink: buildTelegramDeepLink(rawToken, options.botUsername),
    expiresAt,
  }
}

export async function completeTelegramPairing(
  rawToken: string,
  telegramUserId: string,
  telegramChatId: string,
  options: { nowMs?: number; deps?: TelegramPairStoreDeps } = {}
): Promise<
  | { ok: true; userId: string }
  | { ok: false; reason: "invalid_token" | "expired_token" }
> {
  const deps = options.deps ?? defaultDeps
  if (!rawToken || !rawToken.trim()) {
    return { ok: false, reason: "invalid_token" }
  }
  const tokenHash = hashTelegramPairToken(rawToken)
  const record = await deps.findToken(tokenHash)
  if (!record) {
    return { ok: false, reason: "invalid_token" }
  }

  // Always delete one-time token on attempt (even if expired).
  await deps.deleteToken(tokenHash)

  if (isPairTokenExpired(record.expiresAt, options.nowMs ?? Date.now())) {
    return { ok: false, reason: "expired_token" }
  }

  await deps.upsertConnection({
    userId: record.userId,
    telegramUserId,
    telegramChatId,
  })
  return { ok: true, userId: record.userId }
}
