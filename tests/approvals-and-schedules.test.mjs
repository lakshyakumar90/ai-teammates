import assert from "node:assert/strict"
import test from "node:test"
import {
  APPROVAL_TTL_MS,
  createPendingApproval,
  resolveApprovalDecision,
} from "../lib/telegram/approvals.ts"
import {
  isValidCronExpression,
  scheduleRepeatableId,
} from "../lib/queue/schedule-queue.ts"

test("approval waitpoint persists pending state, resumes on Approve, and rejects double-tap", async () => {
  const records = new Map()
  const resumed = []

  const deps = {
    async insertApproval(row) {
      records.set(row.id, { ...row })
    },
    async claimDecision(approvalId, status) {
      const rec = records.get(approvalId)
      if (!rec || rec.status !== "pending") return null
      rec.status = status
      return { ...rec }
    },
    async enqueueResumeRun(job) {
      resumed.push(job)
      return job.runId
    },
  }

  const t0 = 1_700_000_000_000
  const { approvalId } = await createPendingApproval(
    {
      runId: "run_1",
      userId: "user_1",
      chatId: "chat_1",
      botId: "bot_1",
      toolCallId: "tc_1",
      toolName: "bash",
      args: { command: "git push origin upgrade" },
      messages: [{ role: "user", content: "Push my branch" }],
      nowMs: t0,
    },
    deps
  )

  assert.equal(records.get(approvalId).status, "pending")
  assert.equal(records.get(approvalId).expiresAt.getTime(), t0 + APPROVAL_TTL_MS)

  const approved = await resolveApprovalDecision(
    {
      approvalId,
      decision: "approved",
      telegramChatId: "-1001",
      threadId: 5,
      nowMs: t0 + 10_000,
    },
    deps
  )
  assert.equal(approved.ok, true)
  assert.equal(resumed.length, 1)
  assert.equal(resumed[0].resumeApproval.approved, true)
  assert.equal(resumed[0].resumeApproval.toolName, "bash")

  // Second tap on the same button is rejected atomically
  const duplicate = await resolveApprovalDecision(
    { approvalId, decision: "rejected", nowMs: t0 + 11_000 },
    deps
  )
  assert.deepEqual(duplicate, {
    ok: false,
    reason: "not_found_or_already_resolved",
  })
})

test("cron validator accepts standard 5-field expressions and rejects invalid input", () => {
  assert.equal(isValidCronExpression("0 9 * * *"), true)
  assert.equal(isValidCronExpression("*/2 * * * *"), true)
  assert.equal(isValidCronExpression("30 8 * * 1-5"), true)
  assert.equal(isValidCronExpression("invalid cron"), false)
  assert.equal(isValidCronExpression("* * *"), false)
  assert.equal(scheduleRepeatableId("sched_1"), "briefing-sched_1")
})
