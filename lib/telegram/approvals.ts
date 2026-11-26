import { and, eq } from "drizzle-orm"
import { nanoid } from "nanoid"
import type { Message } from "../ai/core/types"
import { defaultModelId } from "../ai/models"
import { db } from "../db/client"
import { pendingApprovals } from "../db/schema"
import { enqueueChatRun, type ChatRunJobData } from "../queue/chat-queue"

export const APPROVAL_TTL_MS = 15 * 60 * 1000 // 15 minutes

export interface PendingApprovalRecord {
  id: string
  runId: string
  userId: string
  chatId: string
  botId: string
  toolCallId: string
  toolName: string
  toolArgsJson: string
  messagesJson: string
  status: "pending" | "approved" | "rejected"
  expiresAt: Date
}

export interface ApprovalStoreDeps {
  insertApproval: (row: PendingApprovalRecord) => Promise<void>
  claimDecision: (
    approvalId: string,
    status: "approved" | "rejected"
  ) => Promise<PendingApprovalRecord | null>
  enqueueResumeRun: (job: ChatRunJobData) => Promise<string>
}

const defaultDeps: ApprovalStoreDeps = {
  async insertApproval(row) {
    await db.insert(pendingApprovals).values(row)
  },
  async claimDecision(approvalId, status) {
    const [updated] = await db
      .update(pendingApprovals)
      .set({ status })
      .where(
        and(
          eq(pendingApprovals.id, approvalId),
          eq(pendingApprovals.status, "pending")
        )
      )
      .returning()
    return (updated as PendingApprovalRecord | undefined) ?? null
  },
  enqueueResumeRun: enqueueChatRun,
}

export async function createPendingApproval(
  params: {
    runId: string
    userId: string
    chatId: string
    botId: string
    toolCallId: string
    toolName: string
    args: Record<string, unknown>
    messages: Message[]
    nowMs?: number
  },
  deps: ApprovalStoreDeps = defaultDeps
): Promise<{ approvalId: string }> {
  const id = `appr_${nanoid(12)}`
  const nowMs = params.nowMs ?? Date.now()
  await deps.insertApproval({
    id,
    runId: params.runId,
    userId: params.userId,
    chatId: params.chatId,
    botId: params.botId,
    toolCallId: params.toolCallId,
    toolName: params.toolName,
    toolArgsJson: JSON.stringify(params.args),
    messagesJson: JSON.stringify(params.messages),
    status: "pending",
    expiresAt: new Date(nowMs + APPROVAL_TTL_MS),
  })
  return { approvalId: id }
}

export async function resolveApprovalDecision(
  params: {
    approvalId: string
    decision: "approved" | "rejected"
    telegramChatId?: string
    threadId?: number
    nowMs?: number
  },
  deps: ApprovalStoreDeps = defaultDeps
): Promise<
  | { ok: true; resumeRunId: string; status: "approved" | "rejected" }
  | { ok: false; reason: "not_found_or_already_resolved" | "expired" }
> {
  const claimed = await deps.claimDecision(params.approvalId, params.decision)
  if (!claimed) {
    return { ok: false, reason: "not_found_or_already_resolved" }
  }

  const nowMs = params.nowMs ?? Date.now()
  if (claimed.expiresAt.getTime() <= nowMs) {
    return { ok: false, reason: "expired" }
  }

  let messages: Message[] = []
  let toolArgs: Record<string, unknown> = {}
  try {
    messages = JSON.parse(claimed.messagesJson) as Message[]
    toolArgs = JSON.parse(claimed.toolArgsJson) as Record<string, unknown>
  } catch {
    messages = []
  }

  const resumeRunId = `resume_${nanoid(12)}`
  await deps.enqueueResumeRun({
    runId: resumeRunId,
    chatId: claimed.chatId,
    userId: claimed.userId,
    botId: claimed.botId,
    modelId: defaultModelId,
    provider: defaultModelId.startsWith("gemini") ? "gemini" : "openai",
    messages,
    channel: params.telegramChatId ? "telegram" : "web",
    telegramChatId: params.telegramChatId,
    threadId: params.threadId,
    resumeApproval: {
      approvalId: claimed.id,
      approved: params.decision === "approved",
      toolCallId: claimed.toolCallId,
      toolName: claimed.toolName,
      toolArgs,
    },
  })

  return { ok: true, resumeRunId, status: params.decision }
}
