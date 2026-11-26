import { parseSseStream } from "../sse-parser"
import { buildPromptPrefixCacheConfig } from "./prompt-cache"
import {
  assertUserApiKey,
  ProviderRequestError,
  type ContentPart,
  type LLMProviderAdapter,
  type LLMStreamRequest,
  type Message,
  type StreamEvent,
  type TokenUsage,
  type ToolDefinition,
} from "../types"

export interface GeminiAdapterOptions {
  baseUrl?: string
}

interface GeminiPart {
  text?: string
  inlineData?: { mimeType: string; data: string }
  functionCall?: { name: string; args?: Record<string, unknown> }
  functionResponse?: { name: string; response: Record<string, unknown> }
}

interface GeminiContent {
  role: "user" | "model"
  parts: GeminiPart[]
}

function toGeminiParts(content: string | ContentPart[]): GeminiPart[] {
  if (typeof content === "string") {
    return content.length > 0 ? [{ text: content }] : []
  }
  const parts: GeminiPart[] = []
  for (const part of content) {
    if (part.type === "text") {
      parts.push({ text: part.text })
    } else {
      parts.push({
        inlineData: {
          mimeType: part.mimeType,
          data: part.data,
        },
      })
    }
  }
  return parts
}

function serializeGeminiContents(messages: Message[]): GeminiContent[] {
  const contents: GeminiContent[] = []
  for (const msg of messages) {
    if (msg.role === "system") continue

    if (msg.role === "assistant") {
      const parts = toGeminiParts(msg.content)
      if (msg.toolCalls) {
        for (const tc of msg.toolCalls) {
          let parsedArgs: Record<string, unknown> = {}
          try {
            parsedArgs = JSON.parse(tc.argumentsJson) as Record<string, unknown>
          } catch {
            parsedArgs = {}
          }
          parts.push({
            functionCall: {
              name: tc.name,
              args: parsedArgs,
            },
          })
        }
      }
      if (parts.length > 0) {
        contents.push({ role: "model", parts })
      }
    } else if (msg.role === "tool") {
      let responseObj: Record<string, unknown>
      if (typeof msg.content === "string") {
        try {
          const parsed = JSON.parse(msg.content)
          responseObj =
            parsed && typeof parsed === "object"
              ? (parsed as Record<string, unknown>)
              : { result: parsed }
        } catch {
          responseObj = { result: msg.content }
        }
      } else {
        responseObj = { result: msg.content }
      }
      contents.push({
        role: "user",
        parts: [
          {
            functionResponse: {
              name: msg.toolName ?? "tool",
              response: responseObj,
            },
          },
        ],
      })
    } else {
      const parts = toGeminiParts(msg.content)
      if (parts.length > 0) {
        contents.push({ role: "user", parts })
      }
    }
  }
  return contents
}

function serializeGeminiTools(tools?: ToolDefinition[]) {
  if (!tools || tools.length === 0) return undefined
  return [
    {
      functionDeclarations: tools.map((tool) => ({
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters,
      })),
    },
  ]
}

interface GeminiSseChunk {
  candidates?: Array<{
    content?: {
      parts?: GeminiPart[]
    }
    finishReason?: string
  }>
  usageMetadata?: {
    promptTokenCount?: number
    candidatesTokenCount?: number
    cachedContentTokenCount?: number
  }
  error?: {
    code?: number
    message?: string
  }
}

export function createGeminiAdapter(
  options: GeminiAdapterOptions = {}
): LLMProviderAdapter {
  const baseUrl = (
    options.baseUrl ?? "https://generativelanguage.googleapis.com/v1beta"
  ).replace(/\/+$/, "")

  return {
    provider: "gemini",
    async *stream(
      request: LLMStreamRequest
    ): AsyncGenerator<StreamEvent, void, unknown> {
      const apiKey = assertUserApiKey(request.apiKey, "gemini")
      const fetchFn = request.fetchImpl ?? fetch

      const body: Record<string, unknown> = {
        contents: serializeGeminiContents(request.messages),
      }
      if (request.systemPrompt) {
        body.systemInstruction = {
          parts: [{ text: request.systemPrompt }],
        }
      }
      const tools = serializeGeminiTools(request.tools)
      if (tools) body.tools = tools

      const generationConfig: Record<string, unknown> = {}
      if (typeof request.temperature === "number") {
        generationConfig.temperature = request.temperature
      }
      if (typeof request.maxOutputTokens === "number") {
        generationConfig.maxOutputTokens = request.maxOutputTokens
      }
      if (Object.keys(generationConfig).length > 0) {
        body.generationConfig = generationConfig
      }

      const url = `${baseUrl}/models/${encodeURIComponent(request.model)}:streamGenerateContent?alt=sse`
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      }
      if (request.systemPrompt) {
        const cache = buildPromptPrefixCacheConfig(request.systemPrompt, request.promptCacheKey)
        Object.assign(headers, cache.geminiCacheHeader)
      }

      const response = await fetchFn(url, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal: request.signal,
      })

      if (!response.ok) {
        const errText = await response.text().catch(() => "")
        throw new ProviderRequestError(
          "gemini",
          response.status,
          `gemini returned HTTP ${response.status}${errText ? `: ${errText.slice(0, 300)}` : ""}`
        )
      }

      if (!response.body) {
        throw new ProviderRequestError(
          "gemini",
          502,
          "gemini returned an empty response body."
        )
      }

      let toolCallCounter = 0
      let emittedToolCall = false
      let finalUsage: TokenUsage | undefined
      let finishReason: "stop" | "tool_calls" | "length" = "stop"

      for await (const frame of parseSseStream(response.body)) {
        const payload = frame.data.trim()
        if (!payload || payload === "[DONE]") continue

        let chunk: GeminiSseChunk
        try {
          chunk = JSON.parse(payload) as GeminiSseChunk
        } catch {
          continue
        }

        if (chunk.error) {
          const code = chunk.error.code ?? 502
          yield {
            type: "error",
            message: chunk.error.message ?? "gemini stream error",
            statusCode: code,
            retryable: code === 429 || code >= 500,
          }
          return
        }

        const candidate = chunk.candidates?.[0]
        const parts = candidate?.content?.parts ?? []
        for (const part of parts) {
          if (typeof part.text === "string" && part.text.length > 0) {
            yield { type: "text_delta", text: part.text }
          }
          if (part.functionCall) {
            const id = `gemini_call_${++toolCallCounter}`
            const argumentsJson = JSON.stringify(part.functionCall.args ?? {})
            emittedToolCall = true
            yield {
              type: "tool_call_delta",
              index: toolCallCounter - 1,
              id,
              name: part.functionCall.name,
              argumentsDelta: argumentsJson,
            }
            yield {
              type: "tool_call_complete",
              id,
              name: part.functionCall.name,
              argumentsJson,
            }
          }
        }

        if (candidate?.finishReason === "MAX_TOKENS") {
          finishReason = "length"
        }

        if (chunk.usageMetadata) {
          finalUsage = {
            inputTokens: chunk.usageMetadata.promptTokenCount ?? 0,
            outputTokens: chunk.usageMetadata.candidatesTokenCount ?? 0,
            ...(chunk.usageMetadata.cachedContentTokenCount !== undefined
              ? {
                  cachedInputTokens:
                    chunk.usageMetadata.cachedContentTokenCount,
                }
              : {}),
          }
          yield { type: "usage", usage: finalUsage }
        }
      }

      if (emittedToolCall) {
        finishReason = "tool_calls"
      }

      yield {
        type: "done",
        finishReason,
        ...(finalUsage ? { usage: finalUsage } : {}),
      }
    },
  }
}

export const geminiAdapter = createGeminiAdapter()
