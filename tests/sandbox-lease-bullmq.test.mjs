import assert from "node:assert/strict"
import { setTimeout as delay } from "node:timers/promises"
import test from "node:test"
import { stopLeaseJobId } from "../lib/queue/sandbox-queue.ts"
import { stopLeaseWithDeps } from "../lib/sandbox-usage.ts"

test("stopLeaseJobId produces deterministic deduplicated job IDs", () => {
  assert.equal(stopLeaseJobId("lease_abc123"), "stop-lease-lease_abc123")
  assert.equal(stopLeaseJobId("lease_abc123"), stopLeaseJobId("lease_abc123"))
})

test("concurrent delayed stop and 1-min recovery cron settle usage exactly once", async () => {
  let leaseRow = {
    id: "lease_1",
    userId: "user_1",
    sandboxId: "sbx_1",
    entryId: "entry_1",
    startsAt: new Date(Date.now() - 10_000),
    stoppingUntil: null,
  }
  let stopCalls = 0
  let settleCalls = 0
  let settledSeconds = 0

  const deps = {
    async claimStopCas(userId, leaseId) {
      if (
        !leaseRow ||
        leaseRow.userId !== userId ||
        leaseRow.id !== leaseId ||
        (leaseRow.stoppingUntil && leaseRow.stoppingUntil > Date.now())
      ) {
        return null
      }
      // Atomic 3-minute CAS lock
      leaseRow.stoppingUntil = Date.now() + 180_000
      return { ...leaseRow }
    },
    async stopSandbox() {
      stopCalls++
      await delay(25)
    },
    async settleUsage(_entryId, seconds) {
      settleCalls++
      settledSeconds = seconds
    },
    async deleteLease() {
      leaseRow = null
    },
    async releaseClaim() {
      if (leaseRow) leaseRow.stoppingUntil = null
    },
  }

  // Fire delayed stop and 1-min recovery cron concurrently
  const [delayedResult, cronResult] = await Promise.all([
    stopLeaseWithDeps("user_1", "lease_1", deps),
    stopLeaseWithDeps("user_1", "lease_1", deps),
  ])

  assert.equal(
    Number(delayedResult) + Number(cronResult),
    1,
    "exactly one concurrent caller must win the 3-minute CAS lock"
  )
  assert.equal(stopCalls, 1)
  assert.equal(settleCalls, 1)
  assert.ok(settledSeconds >= 10)
  assert.equal(leaseRow, null)
})
