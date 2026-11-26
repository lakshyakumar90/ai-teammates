"use server"

import { auth } from "@clerk/nextjs/server"
import { eq } from "drizzle-orm"
import QRCode from "qrcode"
import { authenticationFailure } from "@/lib/auth-policy"
import { db } from "@/lib/db"
import { telegramConnections } from "@/lib/db/schema"
import { issueTelegramPairToken } from "@/lib/telegram/pairing"

export async function createTelegramPairLink() {
  const { userId } = await auth()
  if (!userId) return authenticationFailure

  try {
    const botUsername =
      process.env.TELEGRAM_BOT_USERNAME?.replace(/^@/, "").trim() ||
      "ai_teammates_bot"
    const { deepLink, expiresAt } = await issueTelegramPairToken(userId, {
      botUsername,
    })
    const qrSvg = await QRCode.toString(deepLink, {
      type: "svg",
      width: 184,
      margin: 1,
      color: { dark: "#111827", light: "#ffffff" },
    })

    return {
      success: true as const,
      deepLink,
      qrSvg,
      expiresAt: expiresAt.toISOString(),
      botUsername,
    }
  } catch {
    return { error: "Could not generate a Telegram pairing link. Try again." }
  }
}

export async function disconnectTelegram() {
  const { userId } = await auth()
  if (!userId) return authenticationFailure

  try {
    await db
      .delete(telegramConnections)
      .where(eq(telegramConnections.userId, userId))
    return { success: true as const }
  } catch {
    return { error: "Could not disconnect Telegram. Try again." }
  }
}

export async function getTelegramConnectionStatus(userId: string) {
  const [conn] = await db
    .select()
    .from(telegramConnections)
    .where(eq(telegramConnections.userId, userId))
    .limit(1)

  if (!conn) {
    return { connected: false as const }
  }

  return {
    connected: true as const,
    telegramChatId: conn.telegramChatId,
    defaultBotId: conn.defaultBotId,
    pairedAt: conn.pairedAt.toISOString(),
  }
}
