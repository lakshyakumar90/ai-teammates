import { Queue } from "bullmq"
import { createRedisConnection } from "./redis"

export const SCHEDULED_BRIEFINGS_QUEUE = "scheduled-briefings"

export interface ScheduledBriefingJobData {
  scheduleId: string
  userId: string
  botId: string
  prompt: string
  channel: "telegram" | "web"
}

let scheduleQueueInstance: Queue<ScheduledBriefingJobData> | null = null

export function getScheduleQueue(): Queue<ScheduledBriefingJobData> {
  if (!scheduleQueueInstance) {
    scheduleQueueInstance = new Queue<ScheduledBriefingJobData>(
      SCHEDULED_BRIEFINGS_QUEUE,
      {
        connection: createRedisConnection(),
        defaultJobOptions: {
          attempts: 3,
          backoff: { type: "exponential", delay: 5000 },
          removeOnComplete: { count: 100 },
          removeOnFail: { count: 100 },
        },
      }
    )
  }
  return scheduleQueueInstance
}

export function isValidCronExpression(expr: string): boolean {
  const parts = expr.trim().split(/\s+/)
  if (parts.length !== 5) return false
  const fieldPattern = /^(\*|(\*\/\d+)|(\d+(-\d+)?(\/\d+)?)(,\d+(-\d+)?(\/\d+)?)*)$/
  return parts.every((part) => fieldPattern.test(part))
}

export function scheduleRepeatableId(scheduleId: string): string {
  return `briefing-${scheduleId}`
}

export async function syncScheduledJobToBullMQ(
  job: {
    id: string
    userId: string
    botId: string
    cronExpr: string
    prompt: string
    channel: string
    enabled: boolean
  },
  queue: Queue<ScheduledBriefingJobData> = getScheduleQueue()
): Promise<void> {
  const schedulerId = scheduleRepeatableId(job.id)
  if (!job.enabled) {
    await queue.removeJobScheduler(schedulerId).catch(() => undefined)
    return
  }

  await queue.upsertJobScheduler(
    schedulerId,
    { pattern: job.cronExpr },
    {
      name: "proactive-briefing",
      data: {
        scheduleId: job.id,
        userId: job.userId,
        botId: job.botId,
        prompt: job.prompt,
        channel: job.channel === "web" ? "web" : "telegram",
      },
    }
  )
}

export async function removeScheduledJobFromBullMQ(
  scheduleId: string,
  queue: Queue<ScheduledBriefingJobData> = getScheduleQueue()
): Promise<void> {
  await queue
    .removeJobScheduler(scheduleRepeatableId(scheduleId))
    .catch(() => undefined)
}
