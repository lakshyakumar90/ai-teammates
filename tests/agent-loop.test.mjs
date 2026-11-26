import assert from "node:assert/strict"
import test from "node:test"
import { z } from "zod"
import {
  isDestructiveBashCommand,
  runAgentLoop,
} from "../lib/ai/core/agent-loop.ts"

function createMockProvider(turnHandlers) {
  let callIndex = 0
  return {
    provider: "openai",
    async *stream(request) {
      const handler = turnHandlers[callIndex++]
      if (!handler) throw new Error(`Unexpected provider call #${callIndex}`)
      for (const event of handler(request)) {
        yield event
      }
    },
  }
}

test("executes a 3-step tool call chain and aggregates token usage", async () => {
  const provider = createMockProvider([
    () => [
      { type: "tool_call_complete", id: "c1", name: "stepTool", argumentsJson: '{"n":1}' },
      { type: "usage", usage: { inputTokens: 100, outputTokens: 20 } },
      { type: "done", finishReason: "tool_calls" },
    ],
    () => [
      { type: "tool_call_complete", id: "c2", name: "stepTool", argumentsJson: '{"n":2}' },
      { type: "usage", usage: { inputTokens: 150, outputTokens: 25 } },
      { type: "done", finishReason: "tool_calls" },
    ],
    () => [
      { type: "text_delta", text: "All 2 steps done!" },
      { type: "usage", usage: { inputTokens: 200, outputTokens: 30 } },
      { type: "done", finishReason: "stop" },
    ],
  ])

  const seen = []
  const result = await runAgentLoop({
    provider,
    apiKey: "test-key",
    model: "gpt-4o-mini",
    systemPrompt: "Sys",
    messages: [{ role: "user", content: "Run steps" }],
    tools: {
      stepTool: {
        definition: {
          name: "stepTool",
          description: "Run a step",
          parameters: { type: "object", properties: { n: { type: "number" } }, required: ["n"] },
        },
        schema: z.object({ n: z.number() }),
        async execute(args) {
          seen.push(args.n)
          return { ok: true, n: args.n }
        },
      },
    },
  })

  assert.deepEqual(seen, [1, 2])
  assert.equal(result.steps, 3)
  assert.equal(result.finalText, "All 2 steps done!")
  assert.equal(result.finishReason, "stop")
  assert.deepEqual(result.usage, {
    inputTokens: 450,
    outputTokens: 75,
    cachedInputTokens: 0,
  })
})

test("recovers cleanly from invalid tool JSON arguments on the next step", async () => {
  const provider = createMockProvider([
    () => [
      { type: "tool_call_complete", id: "bad1", name: "echo", argumentsJson: "{broken-json" },
      { type: "done", finishReason: "tool_calls" },
    ],
    (req) => {
      const toolMsg = req.messages.find((m) => m.role === "tool")
      assert.ok(String(toolMsg.content).includes("Invalid JSON"))
      return [
        { type: "tool_call_complete", id: "good1", name: "echo", argumentsJson: '{"msg":"fixed"}' },
        { type: "done", finishReason: "tool_calls" },
      ]
    },
    () => [
      { type: "text_delta", text: "Recovered: fixed" },
      { type: "done", finishReason: "stop" },
    ],
  ])

  const result = await runAgentLoop({
    provider,
    apiKey: "test-key",
    model: "gpt-4o-mini",
    systemPrompt: "Sys",
    messages: [{ role: "user", content: "Test recovery" }],
    tools: {
      echo: {
        definition: {
          name: "echo",
          description: "Echo",
          parameters: { type: "object", properties: { msg: { type: "string" } }, required: ["msg"] },
        },
        schema: z.object({ msg: z.string() }),
        async execute(args) {
          return { echoed: args.msg }
        },
      },
    },
  })

  assert.equal(result.finalText, "Recovered: fixed")
  assert.equal(result.steps, 3)
})

test("SHA-256 scroll-loop breaker fires when identical screenshots repeat", async () => {
  let scrollExecutions = 0
  const events = []
  const provider = createMockProvider([
    () => [
      { type: "tool_call_complete", id: "s1", name: "scroll", argumentsJson: '{"direction":"down"}' },
      { type: "done", finishReason: "tool_calls" },
    ],
    () => [
      { type: "tool_call_complete", id: "s2", name: "scroll", argumentsJson: '{"direction":"down"}' },
      { type: "done", finishReason: "tool_calls" },
    ],
    () => [
      { type: "tool_call_complete", id: "s3", name: "scroll", argumentsJson: '{"direction":"down"}' },
      { type: "done", finishReason: "tool_calls" },
    ],
    () => [
      { type: "text_delta", text: "Stopped scrolling." },
      { type: "done", finishReason: "stop" },
    ],
  ])

  const result = await runAgentLoop({
    provider,
    apiKey: "test-key",
    model: "gpt-4o-mini",
    systemPrompt: "Sys",
    messages: [{ role: "user", content: "Scroll down" }],
    onEvent: (e) => events.push(e),
    tools: {
      scroll: {
        definition: {
          name: "scroll",
          description: "Scroll desktop",
          parameters: { type: "object", properties: { direction: { type: "string" } } },
        },
        async execute() {
          scrollExecutions++
          return { screenshotBase64: "IDENTICAL_FRAME_BYTES" }
        },
      },
    },
  })

  assert.equal(scrollExecutions, 2, "3rd identical scroll should be blocked before execution")
  const breakerEvent = events.find(
    (e) => e.type === "tool_result" && e.isError && e.result?.scrollLoopBreaker
  )
  assert.ok(breakerEvent, "scrollLoopBreaker error event must be emitted")
  assert.equal(result.finalText, "Stopped scrolling.")
})

test("Bot A -> Bot B single-stream handoff swaps prompt, restricts tools, and caps at 1 transfer", async () => {
  const events = []
  const seenPrompts = []
  const seenToolSets = []

  const provider = createMockProvider([
    (req) => {
      seenPrompts.push(req.systemPrompt)
      seenToolSets.push(req.tools.map((t) => t.name).sort())
      return [
        { type: "text_delta", text: "Handing off to Writer. " },
        {
          type: "tool_call_complete",
          id: "h1",
          name: "handoff",
          argumentsJson: '{"botId":"bot_b","reason":"writing task"}',
        },
        { type: "done", finishReason: "tool_calls" },
      ]
    },
    (req) => {
      seenPrompts.push(req.systemPrompt)
      seenToolSets.push(req.tools.map((t) => t.name).sort())
      return [
        { type: "text_delta", text: "Writer here: finished!" },
        { type: "done", finishReason: "stop" },
      ]
    },
  ])

  const result = await runAgentLoop({
    provider,
    apiKey: "test-key",
    model: "gpt-4o-mini",
    mode: "group",
    activeBotId: "bot_a",
    systemPrompt: "You are Researcher (Bot A).",
    messages: [{ role: "user", content: "Research and write summary" }],
    onEvent: (e) => events.push(e),
    onHandoff: ({ toBotId }) => ({
      systemPrompt: `You are Writer (${toBotId}).`,
      toBotName: "Writer",
      allowedTools: ["readMemory", "writeMemory"],
    }),
    tools: {
      handoff: {
        definition: {
          name: "handoff",
          description: "Transfer to another bot",
          parameters: { type: "object", properties: { botId: { type: "string" } }, required: ["botId"] },
        },
        async execute(args) {
          return { handoffToBotId: args.botId, reason: args.reason }
        },
      },
      bash: {
        definition: {
          name: "bash",
          description: "Run bash",
          parameters: { type: "object", properties: {} },
        },
        async execute() {
          return { ok: true }
        },
      },
      readMemory: {
        definition: {
          name: "readMemory",
          description: "Read memory",
          parameters: { type: "object", properties: {} },
        },
        async execute() {
          return { notes: "" }
        },
      },
      writeMemory: {
        definition: {
          name: "writeMemory",
          description: "Write memory",
          parameters: { type: "object", properties: {} },
        },
        async execute() {
          return { ok: true }
        },
      },
    },
  })

  assert.equal(result.handoffCount, 1)
  assert.equal(result.activeBotId, "bot_b")
  assert.equal(seenPrompts[0], "You are Researcher (Bot A).")
  assert.equal(seenPrompts[1], "You are Writer (bot_b).")
  assert.deepEqual(seenToolSets[1], ["readMemory", "writeMemory"])
  assert.ok(events.some((e) => e.type === "bot_switch" && e.toBotId === "bot_b"))
})

test("requiresApproval pauses loop cleanly for destructive bash commands", async () => {
  assert.equal(isDestructiveBashCommand("rm -rf /tmp/build"), true)
  assert.equal(isDestructiveBashCommand("git push origin main"), true)
  assert.equal(isDestructiveBashCommand("ls -la"), false)

  let executed = false
  const events = []
  const provider = createMockProvider([
    () => [
      { type: "tool_call_complete", id: "b1", name: "bash", argumentsJson: '{"command":"rm -rf dist"}' },
      { type: "done", finishReason: "tool_calls" },
    ],
  ])

  const result = await runAgentLoop({
    provider,
    apiKey: "test-key",
    model: "gpt-4o-mini",
    systemPrompt: "Sys",
    messages: [{ role: "user", content: "Clean dist" }],
    onEvent: (e) => events.push(e),
    onApprovalRequired: async () => ({ approvalId: "appr_123" }),
    tools: {
      bash: {
        definition: {
          name: "bash",
          description: "Bash",
          parameters: { type: "object", properties: { command: { type: "string" } }, required: ["command"] },
        },
        requiresApproval: (args) => isDestructiveBashCommand(String(args.command ?? "")),
        async execute() {
          executed = true
          return { stdout: "" }
        },
      },
    },
  })

  assert.equal(executed, false)
  assert.equal(result.finishReason, "approval_paused")
  assert.equal(result.pendingApprovalId, "appr_123")
  assert.ok(events.some((e) => e.type === "approval_required" && e.approvalId === "appr_123"))
})
