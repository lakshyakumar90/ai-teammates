import { DaytonaNotFoundError, type Sandbox } from "@daytona/sdk"
import { and, eq, sql } from "drizzle-orm"
import { nanoid } from "nanoid"
import { scheduleStopSandboxLease } from "./queue/sandbox-queue"
import { createDaytonaClient } from "./daytona-client"
import { db } from "./db/client"
import { sandboxLeases } from "./db/schema"
import {
  ensureUsagePeriod,
  reserveUsage,
  refundUsage,
  settleSandbox,
  usageNow,
} from "./usage"
import { UsageLimitError, usageLimits } from "./usage-policy"
import { logger, errorType } from "./logging"
import { setTimeout as delay } from "node:timers/promises"

export async function stopLease(userId: string, leaseId: string) {
  // Claim the stop before contacting Daytona. Concurrent UI/timer/recovery
  // stops cannot race a replacement session on the same sandbox. A crashed
  // claimant becomes retryable after three minutes.
  const [lease] = await db
    .update(sandboxLeases)
    .set({
      stoppingUntil: sql`date_trunc('milliseconds', now()) + interval '3 minutes'`,
    })
    .where(
      and(
        eq(sandboxLeases.userId, userId),
        eq(sandboxLeases.id, leaseId),
        sql`(stopping_until IS NULL OR stopping_until < now())`
      )
    )
    .returning()
  if (!lease) return
  logger.info("Sandbox lease stopping", { leaseId, sandboxId: lease.sandboxId })
  // Never close a replacement lease. A failed stop retains the lock and retries.
  try {
    try {
      const sandbox = await createDaytonaClient().get(lease.sandboxId)
      if (sandbox.state !== "stopped" && sandbox.state !== "archived")
        await sandbox.stop()
    } catch (error) {
      if (!(error instanceof DaytonaNotFoundError)) throw error
      if (
        !lease.ready &&
        lease.entryId &&
        lease.endsAt.getTime() > (await usageNow())
      )
        throw error
    }
    if (lease.entryId)
      await settleSandbox(
        lease.entryId,
        Math.max(
          1,
          Math.ceil(((await usageNow()) - lease.startsAt.getTime()) / 1000)
        )
      )
    await db
      .delete(sandboxLeases)
      .where(
        and(eq(sandboxLeases.userId, userId), eq(sandboxLeases.id, leaseId))
      )
    logger.info("Sandbox lease stopped", {
      leaseId,
      sandboxId: lease.sandboxId,
    })
  } catch (error) {
    logger.error("Sandbox lease stop failed", {
      leaseId,
      "error.type": errorType(error),
    })
    await db
      .update(sandboxLeases)
      .set({ stoppingUntil: null })
      .where(
        and(
          eq(sandboxLeases.id, leaseId),
          eq(sandboxLeases.stoppingUntil, lease.stoppingUntil!)
        )
      )
    throw error
  }
}

export async function withSandboxLease(
  userId: string,
  sandboxId: string,
  start: () => Promise<Sandbox>
) {
  const period = await ensureUsagePeriod(userId)
  let now = await usageNow()
  let existing = await db.query.sandboxLeases.findFirst({
    where: eq(sandboxLeases.userId, userId),
  })
  // The desktop preview and chat memory can request the same sandbox together.
  // Let the request holding the startup lease finish instead of failing chat.
  const startupDeadline = Date.now() + 30_000
  while (
    existing &&
    !existing.ready &&
    !existing.stoppingUntil &&
    existing.endsAt.getTime() > now &&
    Date.now() < startupDeadline
  ) {
    await delay(500)
    existing = await db.query.sandboxLeases.findFirst({
      where: eq(sandboxLeases.userId, userId),
    })
    now = await usageNow()
  }
  if (existing) {
    if (existing.endsAt.getTime() <= now || existing.stoppingUntil) {
      await stopLease(userId, existing.id)
    } else {
      if (!existing.ready)
        throw new UsageLimitError(
          "The sandbox is starting. Please retry shortly."
        )
      if (existing.sandboxId === sandboxId) {
        const sandbox = await createDaytonaClient().get(sandboxId)
        if (sandbox.state === "started") return sandbox
      }
      // An idle-stopped sandbox needs a new allocation and stop timer.
      await stopLease(userId, existing.id)
    }
  }
  const seconds = Math.min(
    usageLimits.sandboxSessionSeconds,
    Math.floor((period.endsAt.getTime() - now) / 1000)
  )
  if (seconds < 30)
    throw new UsageLimitError(
      "This subscription period is ending. Retry after renewal."
    )
  const lease = {
    userId,
    id: nanoid(),
    sandboxId,
    startsAt: new Date(now),
    endsAt: new Date(now + seconds * 1000),
    ready: false,
  }
  const inserted = await db
    .insert(sandboxLeases)
    .values(lease)
    .onConflictDoNothing()
    .returning()
  if (!inserted.length)
    throw new UsageLimitError(
      "A sandbox is already starting or running. Retry shortly."
    )
  let debit: string | undefined
  let armed = false
  try {
    debit = await reserveUsage(period.id, "sandbox", seconds)
    await db
      .update(sandboxLeases)
      .set({ entryId: debit })
      .where(eq(sandboxLeases.id, lease.id))
    // Schedule a durable wall-clock stop BEFORE starting/provisioning. Idle
    // timeouts alone can be bypassed by activity and are not a spending limit.
    await scheduleStopSandboxLease(userId, lease.id, lease.endsAt)
    armed = true
    logger.info("Sandbox lease allocated", { leaseId: lease.id, seconds })
    const sandbox = await start()
    // No GPUs or unexpectedly large default snapshots are allowed.
    if (
      sandbox.cpu > 2 ||
      sandbox.memory > 4 ||
      sandbox.disk > 10 ||
      sandbox.gpu > 0
    )
      throw new UsageLimitError("This sandbox exceeds the Pro resource limits.")
    if ((await usageNow()) >= lease.endsAt.getTime()) {
      await sandbox.stop()
      throw new UsageLimitError(
        "Sandbox startup exceeded its runtime allocation."
      )
    }
    await sandbox.setAutostopInterval(5)
    await sandbox.setAutoArchiveInterval(60)
    const activated = await db
      .update(sandboxLeases)
      .set({ ready: true, sandboxId: sandbox.id })
      .where(eq(sandboxLeases.id, lease.id))
      .returning()
    if (!activated.length) {
      await sandbox.stop()
      throw new UsageLimitError(
        "This sandbox session was stopped during startup. Please retry."
      )
    }
    logger.info("Sandbox lease ready", {
      leaseId: lease.id,
      sandboxId: sandbox.id,
    })
    return sandbox
  } catch (error) {
    logger.warn("Sandbox lease startup failed", {
      leaseId: lease.id,
      "error.type": errorType(error),
    })
    if (armed) await stopLease(userId, lease.id)
    else await db.delete(sandboxLeases).where(eq(sandboxLeases.id, lease.id))
    // Once a start was attempted, keep the allocated runtime debit; it might
    // have succeeded remotely even when its response was lost.
    if (debit && !armed) await refundUsage(debit)
    throw error
  }
}

export async function managedSandbox(userId: string, sandboxId: string) {
  return withSandboxLease(userId, sandboxId, async () => {
    const sandbox = await createDaytonaClient().get(sandboxId)
    if (sandbox.state !== "started") await sandbox.start()
    return sandbox
  })
}

export async function expiredLeases() {
  return db
    .select()
    .from(sandboxLeases)
    .where(sql`ends_at <= now()`)
}

export async function recoverExpiredSandboxLeases() {
  const expired = await db
    .select({ userId: sandboxLeases.userId, id: sandboxLeases.id })
    .from(sandboxLeases)
    .where(
      sql`ends_at <= now() AND (stopping_until IS NULL OR stopping_until < now())`
    )
  for (const lease of expired) {
    try {
      await stopLease(lease.userId, lease.id)
    } catch (error) {
      logger.error("Failed to recover expired sandbox lease", {
        leaseId: lease.id,
        "error.type": errorType(error),
      })
    }
  }
  return expired.length
}

export interface LeaseStopDeps {
  claimStopCas: (userId: string, leaseId: string) => Promise<{
    id: string
    userId: string
    sandboxId: string
    entryId: string | null
    startsAt: Date
  } | null>
  stopSandbox: (sandboxId: string) => Promise<void>
  settleUsage: (entryId: string, seconds: number) => Promise<void>
  deleteLease: (userId: string, leaseId: string) => Promise<void>
  releaseClaim: (leaseId: string) => Promise<void>
  now?: () => number
}

/**
 * Pure CAS-guarded lease stopper mirroring stopLease() invariants for deterministic
 * concurrency verification (delayed stop vs 1-minute recovery cron).
 */
export async function stopLeaseWithDeps(
  userId: string,
  leaseId: string,
  deps: LeaseStopDeps
): Promise<boolean> {
  const claimed = await deps.claimStopCas(userId, leaseId)
  if (!claimed) return false
  try {
    await deps.stopSandbox(claimed.sandboxId)
    if (claimed.entryId) {
      const nowMs = (deps.now ?? Date.now)()
      const seconds = Math.max(
        1,
        Math.ceil((nowMs - claimed.startsAt.getTime()) / 1000)
      )
      await deps.settleUsage(claimed.entryId, seconds)
    }
    await deps.deleteLease(userId, leaseId)
    return true
  } catch (err) {
    await deps.releaseClaim(leaseId)
    throw err
  }
}
