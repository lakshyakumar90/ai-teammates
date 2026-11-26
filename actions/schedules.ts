"use server"

import { auth } from "@clerk/nextjs/server"
import { and, desc, eq } from "drizzle-orm"
import { z } from "zod"
import { authenticationFailure } from "@/lib/auth-policy"
import { db } from "@/lib/db"
import { bots, scheduledJobs } from "@/lib/db/schema"
import {
  isValidCronExpression,
  removeScheduledJobFromBullMQ,
  syncScheduledJobToBullMQ,
} from "@/lib/queue/schedule-queue"

const createScheduleSchema = z.object({
  botId: z.string().min(1, "Select a teammate"),
  name: z.string().trim().min(1, "Name is required").max(100),
  cronExpr: z
    .string()
    .trim()
    .refine(isValidCronExpression, "Enter a valid 5-field cron expression (e.g. 0 9 * * *)"),
  prompt: z.string().trim().min(3, "Prompt is required").max(2000),
  channel: z.enum(["telegram", "web"]).default("telegram"),
})

export async function listScheduledJobs() {
  const { userId } = await auth()
  if (!userId) return []
  return db
    .select()
    .from(scheduledJobs)
    .where(eq(scheduledJobs.userId, userId))
    .orderBy(desc(scheduledJobs.createdAt))
}

export async function createScheduledJob(input: unknown) {
  const { userId } = await auth()
  if (!userId) return authenticationFailure

  const parsed = createScheduleSchema.safeParse(input)
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid schedule input." }
  }

  const [ownedBot] = await db
    .select({ id: bots.id })
    .from(bots)
    .where(and(eq(bots.id, parsed.data.botId), eq(bots.userId, userId)))
    .limit(1)
  if (!ownedBot) {
    return { error: "Selected teammate was not found." }
  }

  const [created] = await db
    .insert(scheduledJobs)
    .values({
      userId,
      botId: parsed.data.botId,
      name: parsed.data.name,
      cronExpr: parsed.data.cronExpr,
      prompt: parsed.data.prompt,
      channel: parsed.data.channel,
      enabled: true,
    })
    .returning()

  try {
    await syncScheduledJobToBullMQ(created)
  } catch {
    // Allow creation even if Redis is temporarily unreachable; worker syncs on boot.
  }

  return { success: true as const, job: created }
}

export async function toggleScheduledJob(scheduleId: string, enabled: boolean) {
  const { userId } = await auth()
  if (!userId) return authenticationFailure

  const [updated] = await db
    .update(scheduledJobs)
    .set({ enabled })
    .where(
      and(eq(scheduledJobs.id, scheduleId), eq(scheduledJobs.userId, userId))
    )
    .returning()

  if (!updated) return { error: "Schedule not found." }

  try {
    await syncScheduledJobToBullMQ(updated)
  } catch {
    // Best-effort sync
  }

  return { success: true as const, job: updated }
}

export async function deleteScheduledJob(scheduleId: string) {
  const { userId } = await auth()
  if (!userId) return authenticationFailure

  const [deleted] = await db
    .delete(scheduledJobs)
    .where(
      and(eq(scheduledJobs.id, scheduleId), eq(scheduledJobs.userId, userId))
    )
    .returning()

  if (!deleted) return { error: "Schedule not found." }

  try {
    await removeScheduledJobFromBullMQ(deleted.id)
  } catch {
    // Best-effort cleanup
  }

  return { success: true as const }
}
