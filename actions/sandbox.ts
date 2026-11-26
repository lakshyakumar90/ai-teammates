"use server"

import { auth } from "@clerk/nextjs/server"
import { and, eq } from "drizzle-orm"
import { authenticationFailure } from "@/lib/auth-policy"
import { createDaytonaClient } from "@/lib/daytona-client"
import { applySandboxEgressPolicy } from "@/lib/daytona-egress"
import { db } from "@/lib/db"
import { bots } from "@/lib/db/schema"
import { withSandboxLease } from "@/lib/sandbox-usage"
import { getPaidAccessError } from "@/lib/billing"

const inFlightWarmups = new Map<string, Promise<{ warmed: boolean; sandboxId: string }>>()

/**
 * Idempotent optimistic sandbox pre-warming triggered when opening a 1:1 chat.
 * Deduplicates concurrent warm-up requests per user+bot so cold-start latency
 * (5-15s) is absorbed before the user sends their first prompt.
 */
export async function warmSandbox(botId: string) {
  const { userId } = await auth()
  if (!userId) return authenticationFailure

  const denied = await getPaidAccessError()
  if (denied) return denied

  const [bot] = await db
    .select({ id: bots.id, sandboxId: bots.sandboxId })
    .from(bots)
    .where(and(eq(bots.id, botId), eq(bots.userId, userId)))
    .limit(1)

  if (!bot?.sandboxId) {
    return { warmed: false as const, reason: "no_sandbox" }
  }

  const dedupeKey = `${userId}:${bot.sandboxId}`
  const existing = inFlightWarmups.get(dedupeKey)
  if (existing) {
    return existing
  }

  const sandboxId = bot.sandboxId
  const task = (async () => {
    try {
      const daytona = createDaytonaClient()
      await withSandboxLease(userId, sandboxId, async () => {
        const sandbox = await daytona.get(sandboxId)
        if (sandbox.state !== "started") {
          await sandbox.start(60)
        }
        await applySandboxEgressPolicy(sandbox)
        return sandbox
      })
      return { warmed: true as const, sandboxId }
    } catch {
      return { warmed: false as const, sandboxId }
    } finally {
      inFlightWarmups.delete(dedupeKey)
    }
  })()

  inFlightWarmups.set(dedupeKey, task)
  return task
}
