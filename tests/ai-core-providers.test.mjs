import assert from "node:assert/strict"
import test from "node:test"
import { parseSseStream } from "../lib/ai/core/sse-parser.ts"
import {
  createOpenAIAdapter,
  openrouterAdapter,
} from "../lib/ai/core/providers/openai.ts"
import { createGeminiAdapter } from "../lib/ai/core/providers/gemini.ts"
import { ProviderRequestError } from "../lib/ai/core/types.ts"

function streamFromChunks(chunks) {
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(
          typeof chunk === "string" ? new TextEncoder().encode(chunk) : chunk
        )
      }
      controller.close()
    },
  })
}

async function collect(gen) {
  const items = []
  for await (const item of gen) items.push(item)
  return items
}

test("parseSseStream handles split multi-byte UTF-8 characters and partial frames", async () => {
  const payload = 'data: {"text":"Hello 🚀 世界"}\n\n: keepalive\n\ndata: [DONE]\n\n'
  const fullBytes = new TextEncoder().encode(payload)
  // Slice right inside the 4-byte rocket emoji and 3-byte CJK chars
  const chunks = [
    fullBytes.slice(0, 16),
    fullBytes.slice(16, 18),
    fullBytes.slice(18, 22),
    fullBytes.slice(22, 26),
    fullBytes.slice(26),
  ]

  const frames = await collect(parseSseStream(streamFromChunks(chunks)))
  assert.equal(frames.length, 2)
  assert.deepEqual(JSON.parse(frames[0].data), { text: "Hello 🚀 世界" })
  assert.equal(frames[1].data, "[DONE]")
})

test("parseSseStream handles CRLF delimiters and multi-line data blocks", async () => {
  const chunks = [
    "event: delta\r\nid: 1-0\r\ndata: line1\r\ndata: line2\r\n\r\n",
  ]
  const frames = await collect(parseSseStream(streamFromChunks(chunks)))
  assert.deepEqual(frames, [
    { event: "delta", id: "1-0", data: "line1\nline2" },
  ])
})

test("OpenAI and Gemini adapters reject empty API keys without env fallback", async () => {
  const openai = createOpenAIAdapter()
  const gemini = createGeminiAdapter()

  await assert.rejects(
    async () =>
      collect(
        openai.stream({
          apiKey: "   ",
          model: "gpt-4o-mini",
          messages: [{ role: "user", content: "hi" }],
        })
      ),
    (err) => err instanceof ProviderRequestError && err.statusCode === 401
  )

  await assert.rejects(
    async () =>
      collect(
        gemini.stream({
          apiKey: "",
          model: "gemini-2.5-flash",
          messages: [{ role: "user", content: "hi" }],
        })
      ),
    (err) => err instanceof ProviderRequestError && err.statusCode === 401
  )
})

test("OpenAI adapter streams text, fragmented tool calls, and usage cleanly", async () => {
  const sseChunks = [
    'data: {"choices":[{"delta":{"content":"Let me "}}]}\n\n',
    'data: {"choices":[{"delta":{"content":"check."}}]}\n\n',
    'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"bash","arguments":"{\\"cmd\\":"}}]}}]}\n\n',
    'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\\"ls\\"}"}}]},"finish_reason":"tool_calls"}]}\n\n',
    'data: {"choices":[],"usage":{"prompt_tokens":120,"completion_tokens":45,"prompt_tokens_details":{"cached_tokens":80}}}\n\n',
    "data: [DONE]\n\n",
  ]

  let capturedAuth = ""
  let capturedBody = null
  const mockFetch = async (_url, init) => {
    capturedAuth = init.headers.Authorization
    capturedBody = JSON.parse(init.body)
    return new Response(streamFromChunks(sseChunks), {
      status: 200,
      headers: { "Content-Type": "text/event-stream" },
    })
  }

  const events = await collect(
    openrouterAdapter.stream({
      apiKey: "sk-or-test-key",
      model: "openai/gpt-4o-mini",
      systemPrompt: "Be helpful",
      messages: [{ role: "user", content: "List files" }],
      fetchImpl: mockFetch,
    })
  )

  assert.equal(capturedAuth, "Bearer sk-or-test-key")
  assert.deepEqual(capturedBody.stream_options, { include_usage: true })

  const text = events
    .filter((e) => e.type === "text_delta")
    .map((e) => e.text)
    .join("")
  assert.equal(text, "Let me check.")

  const completed = events.find((e) => e.type === "tool_call_complete")
  assert.deepEqual(completed, {
    type: "tool_call_complete",
    id: "call_1",
    name: "bash",
    argumentsJson: '{"cmd":"ls"}',
  })

  const done = events.find((e) => e.type === "done")
  assert.equal(done.finishReason, "tool_calls")
  assert.deepEqual(done.usage, {
    inputTokens: 120,
    outputTokens: 45,
    cachedInputTokens: 80,
  })
})

test("Gemini adapter streams text, functionCall, and non-200 errors properly", async () => {
  const sseChunks = [
    'data: {"candidates":[{"content":{"parts":[{"text":"Checking repo..."}]}}]}\n\n',
    'data: {"candidates":[{"content":{"parts":[{"functionCall":{"name":"readFile","args":{"path":"README.md"}}}]}}],"usageMetadata":{"promptTokenCount":50,"candidatesTokenCount":12,"cachedContentTokenCount":20}}\n\n',
  ]

  let capturedHeaderKey = ""
  const gemini = createGeminiAdapter()
  const events = await collect(
    gemini.stream({
      apiKey: "AIzaTestKey",
      model: "gemini-2.5-flash",
      messages: [{ role: "user", content: "Read README" }],
      fetchImpl: async (_url, init) => {
        capturedHeaderKey = init.headers["x-goog-api-key"]
        return new Response(streamFromChunks(sseChunks), { status: 200 })
      },
    })
  )

  assert.equal(capturedHeaderKey, "AIzaTestKey")
  assert.equal(
    events.find((e) => e.type === "text_delta")?.text,
    "Checking repo..."
  )
  const tc = events.find((e) => e.type === "tool_call_complete")
  assert.equal(tc.name, "readFile")
  assert.deepEqual(JSON.parse(tc.argumentsJson), { path: "README.md" })

  // Non-200 error handling
  await assert.rejects(
    async () =>
      collect(
        gemini.stream({
          apiKey: "AIzaTestKey",
          model: "gemini-2.5-flash",
          messages: [{ role: "user", content: "Fail" }],
          fetchImpl: async () =>
            new Response('{"error":"rate limited"}', { status: 429 }),
        })
      ),
    (err) =>
      err instanceof ProviderRequestError &&
      err.statusCode === 429 &&
      err.retryable === true
  )
})
