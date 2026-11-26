"use server"

import { auth } from "@clerk/nextjs/server"
import { and, eq } from "drizzle-orm"
import { nanoid } from "nanoid"
import { z } from "zod"
import { authenticationFailure } from "@/lib/auth-policy"
import { encryptConnection } from "@/lib/connection-crypto"
import { db } from "@/lib/db"
import { botMcpServers, bots } from "@/lib/db/schema"

const addServerSchema = z.object({
  botId: z.string().min(1),
  name: z.string().trim().min(1, "Server name is required").max(80),
  url: z
    .string()
    .trim()
    .url("Enter a valid HTTPS or HTTP MCP server URL")
    .refine(
      (val) => val.startsWith("https://") || val.startsWith("http://"),
      "Only HTTP/HTTPS MCP endpoints are supported"
    ),
  authHeader: z.string().trim().max(500).optional(),
})

async function verifyBotOwnership(userId: string, botId: string) {
  const [bot] = await db
    .select({ id: bots.id })
    .from(bots)
    .where(and(eq(bots.id, botId), eq(bots.userId, userId)))
    .limit(1)
  return Boolean(bot)
}

export async function listBotMcpServers(botId: string) {
  const { userId } = await auth()
  if (!userId || !(await verifyBotOwnership(userId, botId))) return []

  const rows = await db
    .select({
      id: botMcpServers.id,
      botId: botMcpServers.botId,
      name: botMcpServers.name,
      url: botMcpServers.url,
      enabled: botMcpServers.enabled,
      hasAuthHeader: botMcpServers.encryptedAuthHeader,
      createdAt: botMcpServers.createdAt,
    })
    .from(botMcpServers)
    .where(eq(botMcpServers.botId, botId))

  return rows.map((row) => ({
    id: row.id,
    botId: row.botId,
    name: row.name,
    url: row.url,
    enabled: row.enabled,
    hasAuthHeader: Boolean(row.hasAuthHeader),
    createdAt: row.createdAt.toISOString(),
  }))
}

export async function addBotMcpServer(input: unknown) {
  const { userId } = await auth()
  if (!userId) return authenticationFailure

  const parsed = addServerSchema.safeParse(input)
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid MCP server config." }
  }

  if (!(await verifyBotOwnership(userId, parsed.data.botId))) {
    return { error: "Teammate not found." }
  }

  const id = nanoid()
  const encryptedAuthHeader = parsed.data.authHeader
    ? encryptConnection(
        { header: parsed.data.authHeader },
        `mcp:${parsed.data.botId}:${id}`
      )
    : null

  const [created] = await db
    .insert(botMcpServers)
    .values({
      id,
      botId: parsed.data.botId,
      name: parsed.data.name,
      url: parsed.data.url,
      encryptedAuthHeader,
      enabled: true,
    })
    .returning()

  return {
    success: true as const,
    server: {
      id: created.id,
      botId: created.botId,
      name: created.name,
      url: created.url,
      enabled: created.enabled,
      hasAuthHeader: Boolean(created.encryptedAuthHeader),
      createdAt: created.createdAt.toISOString(),
    },
  }
}

export async function toggleBotMcpServer(
  botId: string,
  serverId: string,
  enabled: boolean
) {
  const { userId } = await auth()
  if (!userId) return authenticationFailure
  if (!(await verifyBotOwnership(userId, botId))) {
    return { error: "Teammate not found." }
  }

  await db
    .update(botMcpServers)
    .set({ enabled })
    .where(and(eq(botMcpServers.id, serverId), eq(botMcpServers.botId, botId)))

  return { success: true as const }
}

export async function deleteBotMcpServer(botId: string, serverId: string) {
  const { userId } = await auth()
  if (!userId) return authenticationFailure
  if (!(await verifyBotOwnership(userId, botId))) {
    return { error: "Teammate not found." }
  }

  await db
    .delete(botMcpServers)
    .where(and(eq(botMcpServers.id, serverId), eq(botMcpServers.botId, botId)))

  return { success: true as const }
}
