import { Queue } from "bullmq"
import { createRedisConnection } from "./redis"

export const SANDBOX_LEASES_QUEUE = "sandbox-leases"

export type SandboxLeaseJobData =
  | {
      kind: "stop-lease"
      userId: string
      leaseId: string
    }
  | {
      kind: "recover-expired-leases"
    }

let sandboxQueueInstance: Queue<SandboxLeaseJobData> | null = null

export function getSandboxQueue(): Queue<SandboxLeaseJobData> {
  if (!sandboxQueueInstance) {
    sandboxQueueInstance = new Queue<SandboxLeaseJobData>(
      SANDBOX_LEASES_QUEUE,
      {
        connection: createRedisConnection(),
        defaultJobOptions: {
          attempts: 5,
          backoff: { type: "exponential", delay: 3000 },
          removeOnComplete: { count: 200 },
          removeOnFail: { count: 200 },
        },
      }
    )
  }
  return sandboxQueueInstance
}

export function stopLeaseJobId(leaseId: string): string {
  return `stop-lease-${leaseId}`
}

export async function scheduleStopSandboxLease(
  userId: string,
  leaseId: string,
  endsAt: Date,
  queue: Queue<SandboxLeaseJobData> = getSandboxQueue()
): Promise<string> {
  const delayMs = Math.max(0, endsAt.getTime() - Date.now())
  const jobId = stopLeaseJobId(leaseId)
  const job = await queue.add(
    "stop-sandbox-lease",
    { kind: "stop-lease", userId, leaseId },
    { jobId, delay: delayMs }
  )
  return job.id ?? jobId
}

export async function registerSandboxRecoveryCron(
  queue: Queue<SandboxLeaseJobData> = getSandboxQueue()
): Promise<void> {
  await queue.upsertJobScheduler(
    "recover-expired-sandbox-leases",
    { every: 60_000 },
    {
      name: "recover-expired-sandbox-leases",
      data: { kind: "recover-expired-leases" },
    }
  )
}
