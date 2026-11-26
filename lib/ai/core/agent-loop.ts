import { createHash } from "node:crypto"
import type { z } from "zod"
import type {
  LLMProviderAdapter,
  Message,
  StreamEvent,
  TokenUsage,
  ToolCall,
  ToolDefinition,
} from "./types"

export interface ExecutableTool<TArgs = Record<string, unknown>> {
  definition: ToolDefinition
  schema?: z.ZodType<TArgs>
  /** Tools in the same serialGroup (e.g. "x11") execute strictly one at a time. */
  serialGroup?: string
  /** If true or returns true for args, pauses the agent loop for human approval. */
  requiresApproval?: boolean | ((args: TArgs) => boolean)
  execute: (
    args: TArgs,
    ctx: { step: number; toolCallId: string; signal?: AbortSignal }
  ) => Promise<unknown>
}

export interface HandoffSwapResult {
  systemPrompt: string
  toBotName?: string
  allowedTools?: string[]
}

export interface BeforeStepContext {
  step: number
  maxSteps: number
  systemPrompt: string
  messages: Message[]
  activeToolNames: string[]
  activeBotId?: string
  handoffCount: number
}

export interface BeforeStepOverride {
  systemPrompt?: string
  activeToolNames?: string[]
}

export interface ApprovalPausePayload {
  toolCallId: string
  toolName: string
  args: Record<string, unknown>
  messages: Message[]
  step: number
  systemPrompt: string
}

export interface RunAgentLoopParams {
  provider: LLMProviderAdapter
  apiKey: string
  model: string
  systemPrompt: string
  messages: Message[]
  tools: Record<string, ExecutableTool<any>> // eslint-disable-line @typescript-eslint/no-explicit-any
  maxSteps?: number
  mode?: "direct" | "group"
  activeBotId?: string
  promptCacheKey?: string
  signal?: AbortSignal
  fetchImpl?: typeof fetch
  onEvent?: (event: StreamEvent) => void | Promise<void>
  beforeStep?: (
    ctx: BeforeStepContext
  ) => BeforeStepOverride | void | Promise<BeforeStepOverride | void>
  onHandoff?: (params: {
    fromBotId: string
    toBotId: string
    reason?: string
  }) => Promise<HandoffSwapResult> | HandoffSwapResult
  onApprovalRequired?: (
    payload: ApprovalPausePayload
  ) => Promise<{ approvalId: string }> | { approvalId: string }
}

export interface AgentLoopResult {
  finalText: string
  messages: Message[]
  steps: number
  usage: TokenUsage
  finishReason: "stop" | "length" | "max_steps" | "approval_paused" | "error"
  handoffCount: number
  activeBotId?: string
  pendingApprovalId?: string
}

const DEFAULT_X11_TOOLS = new Set([
  "click",
  "doubleClick",
  "rightClick",
  "move",
  "drag",
  "scroll",
  "type",
  "key",
  "viewScreen",
  "showScreen",
])

const DESTRUCTIVE_BASH_PATTERNS = [
  /\brm\s+-[a-zA-Z]*r[a-zA-Z]*f?\b/,
  /\bgit\s+push\b/,
  /\bgit\s+reset\s+--hard\b/,
  /\bcurl\b.*(-X\s*(POST|PUT|DELETE|PATCH)|--data|-d\b)/i,
  /\bdd\s+if=/,
  /\bmkfs\b/,
]

export function isDestructiveBashCommand(command: string): boolean {
  return DESTRUCTIVE_BASH_PATTERNS.some((re) => re.test(command))
}

function sha256(input: string): string {
  return createHash("sha256").update(input).digest("hex")
}

export async function runAgentLoop(
  params: RunAgentLoopParams
): Promise<AgentLoopResult> {
  const maxSteps = params.maxSteps ?? (params.mode === "group" ? 6 : 20)
  let currentSystemPrompt = params.systemPrompt
  let currentBotId = params.activeBotId ?? "bot_primary"
  let activeToolNames = Object.keys(params.tools)
  let handoffCount = 0

  const history: Message[] = [...params.messages]
  const totalUsage: TokenUsage = {
    inputTokens: 0,
    outputTokens: 0,
    cachedInputTokens: 0,
  }

  // Serialized promise queues keyed by serialGroup (e.g. X11 desktop mutations).
  const serialQueues = new Map<string, Promise<unknown>>()
  const runInSerialGroup = <T>(
    group: string,
    fn: () => Promise<T>
  ): Promise<T> => {
    const prev = serialQueues.get(group) ?? Promise.resolve()
    const next = prev.then(fn, fn)
    serialQueues.set(
      group,
      next.catch(() => undefined)
    )
    return next
  }

  // SHA-256 scroll-loop detector state.
  let lastScrollKey: string | null = null
  let lastScrollScreenHash: string | null = null
  let consecutiveUnchangedScrolls = 0

  const emit = async (event: StreamEvent) => {
    if (params.onEvent) await params.onEvent(event)
  }

  let finalText = ""
  let stepsExecuted = 0

  for (let step = 1; step <= maxSteps; step++) {
    stepsExecuted = step

    if (params.beforeStep) {
      const override = await params.beforeStep({
        step,
        maxSteps,
        systemPrompt: currentSystemPrompt,
        messages: history,
        activeToolNames,
        activeBotId: currentBotId,
        handoffCount,
      })
      if (override?.systemPrompt !== undefined) {
        currentSystemPrompt = override.systemPrompt
      }
      if (override?.activeToolNames !== undefined) {
        activeToolNames = override.activeToolNames
      }
    }

    const activeDefs: ToolDefinition[] = activeToolNames
      .map((name) => params.tools[name]?.definition)
      .filter((d): d is ToolDefinition => Boolean(d))

    let stepText = ""
    const stepToolCalls: ToolCall[] = []
    const partialByIndex = new Map<
      number,
      { id: string; name: string; argumentsJson: string }
    >()
    let stepFinishReason: "stop" | "tool_calls" | "length" = "stop"
    let streamError: string | null = null

    for await (const event of params.provider.stream({
      apiKey: params.apiKey,
      model: params.model,
      systemPrompt: currentSystemPrompt,
      messages: history,
      tools: activeDefs.length > 0 ? activeDefs : undefined,
      promptCacheKey: params.promptCacheKey,
      signal: params.signal,
      fetchImpl: params.fetchImpl,
    })) {
      if (event.type === "text_delta") {
        stepText += event.text
        finalText += event.text
        await emit(event)
      } else if (event.type === "tool_call_delta") {
        const cur = partialByIndex.get(event.index) ?? {
          id: event.id ?? `call_${step}_${event.index}`,
          name: event.name ?? "",
          argumentsJson: "",
        }
        if (event.id) cur.id = event.id
        if (event.name) cur.name = event.name
        cur.argumentsJson += event.argumentsDelta
        partialByIndex.set(event.index, cur)
        await emit(event)
      } else if (event.type === "tool_call_complete") {
        stepToolCalls.push({
          id: event.id,
          name: event.name,
          argumentsJson: event.argumentsJson,
        })
        await emit(event)
      } else if (event.type === "usage") {
        totalUsage.inputTokens += event.usage.inputTokens
        totalUsage.outputTokens += event.usage.outputTokens
        if (event.usage.cachedInputTokens) {
          totalUsage.cachedInputTokens =
            (totalUsage.cachedInputTokens ?? 0) + event.usage.cachedInputTokens
        }
        await emit(event)
      } else if (event.type === "error") {
        streamError = event.message
        await emit(event)
        break
      } else if (event.type === "done") {
        if (event.finishReason === "length" || event.finishReason === "tool_calls") {
          stepFinishReason = event.finishReason
        } else {
          stepFinishReason = "stop"
        }
      }
    }

    if (streamError) {
      return {
        finalText,
        messages: history,
        steps: stepsExecuted,
        usage: totalUsage,
        finishReason: "error",
        handoffCount,
        activeBotId: currentBotId,
      }
    }

    // Fallback: if a provider only sent tool_call_delta without tool_call_complete
    if (stepToolCalls.length === 0 && partialByIndex.size > 0) {
      const sorted = [...partialByIndex.entries()].sort(([a], [b]) => a - b)
      for (const [, tc] of sorted) {
        stepToolCalls.push(tc)
      }
    }

    // No tool calls -> turn is complete.
    if (stepToolCalls.length === 0) {
      history.push({ role: "assistant", content: stepText })
      await emit({
        type: "done",
        finishReason: stepFinishReason === "length" ? "length" : "stop",
        usage: totalUsage,
      })
      return {
        finalText,
        messages: history,
        steps: stepsExecuted,
        usage: totalUsage,
        finishReason: stepFinishReason === "length" ? "length" : "stop",
        handoffCount,
        activeBotId: currentBotId,
      }
    }

    // Append assistant tool_calls message.
    history.push({
      role: "assistant",
      content: stepText,
      toolCalls: stepToolCalls,
    })

    // Execute each tool call in order (serializing X11 tools via serialGroup).
    for (const tc of stepToolCalls) {
      const startedAt = Date.now()
      const tool = params.tools[tc.name]

      if (!tool || !activeToolNames.includes(tc.name)) {
        const errResult = {
          error: `Tool "${tc.name}" is not available in the current step.`,
        }
        history.push({
          role: "tool",
          toolCallId: tc.id,
          toolName: tc.name,
          content: JSON.stringify(errResult),
        })
        await emit({
          type: "tool_result",
          toolCallId: tc.id,
          toolName: tc.name,
          result: errResult,
          durationMs: Date.now() - startedAt,
          isError: true,
        })
        continue
      }

      // Parse tool JSON arguments safely.
      let parsedRaw: unknown
      try {
        parsedRaw = JSON.parse(tc.argumentsJson || "{}")
      } catch (err) {
        const errResult = {
          error: `Invalid JSON arguments for tool "${tc.name}": ${err instanceof Error ? err.message : "parse error"}. Retry with valid JSON.`,
        }
        history.push({
          role: "tool",
          toolCallId: tc.id,
          toolName: tc.name,
          content: JSON.stringify(errResult),
        })
        await emit({
          type: "tool_result",
          toolCallId: tc.id,
          toolName: tc.name,
          result: errResult,
          durationMs: Date.now() - startedAt,
          isError: true,
        })
        continue
      }

      // Validate parsed args with Zod if schema is supplied.
      let validatedArgs = parsedRaw as Record<string, unknown>
      if (tool.schema) {
        const validation = tool.schema.safeParse(parsedRaw)
        if (!validation.success) {
          const errResult = {
            error: `Argument validation failed for "${tc.name}": ${validation.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`,
          }
          history.push({
            role: "tool",
            toolCallId: tc.id,
            toolName: tc.name,
            content: JSON.stringify(errResult),
          })
          await emit({
            type: "tool_result",
            toolCallId: tc.id,
            toolName: tc.name,
            result: errResult,
            durationMs: Date.now() - startedAt,
            isError: true,
          })
          continue
        }
        validatedArgs = validation.data as Record<string, unknown>
      }

      // Human-in-the-loop approval waitpoint check.
      const needsApproval =
        typeof tool.requiresApproval === "function"
          ? tool.requiresApproval(validatedArgs)
          : Boolean(tool.requiresApproval)

      if (needsApproval && params.onApprovalRequired) {
        const { approvalId } = await params.onApprovalRequired({
          toolCallId: tc.id,
          toolName: tc.name,
          args: validatedArgs,
          messages: history,
          step,
          systemPrompt: currentSystemPrompt,
        })
        await emit({
          type: "approval_required",
          approvalId,
          toolName: tc.name,
          args: validatedArgs,
        })
        await emit({
          type: "done",
          finishReason: "approval_paused",
          usage: totalUsage,
        })
        return {
          finalText,
          messages: history,
          steps: stepsExecuted,
          usage: totalUsage,
          finishReason: "approval_paused",
          handoffCount,
          activeBotId: currentBotId,
          pendingApprovalId: approvalId,
        }
      }

      // SHA-256 scroll-loop breaker check before issuing another identical scroll.
      if (tc.name === "scroll") {
        const scrollKey = `${String(validatedArgs.direction ?? "down")}:${String(validatedArgs.x ?? "")}:${String(validatedArgs.y ?? "")}`
        if (lastScrollKey === scrollKey && consecutiveUnchangedScrolls >= 2) {
          const breakerResult = {
            error:
              "Scroll loop detected: repeated scrolling produced identical screen hashes (SHA-256 unchanged). Stop scrolling in this direction and inspect or answer.",
            scrollLoopBreaker: true,
          }
          history.push({
            role: "tool",
            toolCallId: tc.id,
            toolName: tc.name,
            content: JSON.stringify(breakerResult),
          })
          await emit({
            type: "tool_result",
            toolCallId: tc.id,
            toolName: tc.name,
            result: breakerResult,
            durationMs: Date.now() - startedAt,
            isError: true,
          })
          continue
        }
      } else {
        // Any non-scroll action resets scroll-loop tracking.
        lastScrollKey = null
        lastScrollScreenHash = null
        consecutiveUnchangedScrolls = 0
      }

      // Execute tool (serialized for X11/computer tools).
      const group =
        tool.serialGroup ??
        (DEFAULT_X11_TOOLS.has(tc.name) ? "x11" : undefined)

      let result: unknown
      let isError = false
      try {
        const runner = () =>
          tool.execute(validatedArgs, {
            step,
            toolCallId: tc.id,
            signal: params.signal,
          })
        result = group ? await runInSerialGroup(group, runner) : await runner()
      } catch (err) {
        isError = true
        result = {
          error:
            err instanceof Error
              ? err.message
              : `Tool "${tc.name}" failed unexpectedly.`,
        }
      }

      // Update SHA-256 scroll-loop detector after scroll execution.
      if (tc.name === "scroll" && !isError && result && typeof result === "object") {
        const scrollKey = `${String(validatedArgs.direction ?? "down")}:${String(validatedArgs.x ?? "")}:${String(validatedArgs.y ?? "")}`
        const rec = result as Record<string, unknown>
        const rawImage =
          typeof rec.screenshotBase64 === "string"
            ? rec.screenshotBase64
            : typeof rec.screenshot === "string"
              ? rec.screenshot
              : JSON.stringify(rec)
        const currentHash = sha256(rawImage)

        if (lastScrollKey === scrollKey && lastScrollScreenHash === currentHash) {
          consecutiveUnchangedScrolls += 1
        } else {
          lastScrollKey = scrollKey
          lastScrollScreenHash = currentHash
          consecutiveUnchangedScrolls = 1
        }
      }

      // Single-stream group handoff handling (strictly capped at 1 transfer).
      if (
        tc.name === "handoff" &&
        !isError &&
        result &&
        typeof result === "object" &&
        "handoffToBotId" in (result as Record<string, unknown>)
      ) {
        const handoffData = result as {
          handoffToBotId: string
          handoffToBotName?: string
          reason?: string
        }
        if (handoffCount >= 1) {
          isError = true
          result = {
            error:
              "Handoff limit reached: only 1 bot transfer is allowed per turn. Answer directly.",
          }
        } else if (handoffData.handoffToBotId === currentBotId) {
          isError = true
          result = { error: "Cannot hand off to the currently active bot." }
        } else {
          handoffCount += 1
          const fromBotId = currentBotId
          currentBotId = handoffData.handoffToBotId
          let toBotName = handoffData.handoffToBotName ?? currentBotId

          if (params.onHandoff) {
            const swapped = await params.onHandoff({
              fromBotId,
              toBotId: currentBotId,
              reason: handoffData.reason,
            })
            currentSystemPrompt = swapped.systemPrompt
            if (swapped.toBotName) toBotName = swapped.toBotName
            activeToolNames = swapped.allowedTools ?? [
              "readMemory",
              "writeMemory",
            ]
          } else {
            activeToolNames = ["readMemory", "writeMemory"]
          }

          await emit({
            type: "bot_switch",
            fromBotId,
            toBotId: currentBotId,
            toBotName,
            reason: handoffData.reason,
          })
        }
      }

      history.push({
        role: "tool",
        toolCallId: tc.id,
        toolName: tc.name,
        content: typeof result === "string" ? result : JSON.stringify(result),
      })
      await emit({
        type: "tool_result",
        toolCallId: tc.id,
        toolName: tc.name,
        result,
        durationMs: Date.now() - startedAt,
        isError,
      })
    }
  }

  await emit({
    type: "done",
    finishReason: "max_steps",
    usage: totalUsage,
  })

  return {
    finalText,
    messages: history,
    steps: stepsExecuted,
    usage: totalUsage,
    finishReason: "max_steps",
    handoffCount,
    activeBotId: currentBotId,
  }
}
