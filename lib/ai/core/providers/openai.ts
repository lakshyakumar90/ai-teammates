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

export interface OpenAIAdapterOptions {
  provider?: "openai" | "openrouter"
  baseUrl?: string
  extraHeaders?: Record<string, string>
}

interface OpenAIMessagePayload {
  role: "system" | "user" | "assistant" | "tool"
  content:
    | string
    | Array<
        | { type: "text"; text: string }
        | { type: "image_url"; image_url: { url: string } }
      >
    | null
  tool_calls?: Array<{
    id: string
    type: "function"
    function: { name: string; arguments: string }
  }>
  tool_call_id?: string
}

function toOpenAIContent(
  content: string | ContentPart[]
): OpenAIMessagePayload["content"] {
  if (typeof content === "string") return content
  return content.map((part) => {
    if (part.type === "text") {
      return { type: "text" as const, text: part.text }
    }
    const url = part.data.startsWith("http")
      ? part.data
      : `data:${part.mimeType};base64,${part.data}`
    return {
      type: "image_url" as const,
      image_url: { url },
    }
  })
}

function serializeMessages(
  systemPrompt: string | undefined,
  messages: Message[]
): OpenAIMessagePayload[] {
  const out: OpenAIMessagePayload[] = []
  if (systemPrompt) {
    out.push({ role: "system", content: systemPrompt })
  }
  for (const msg of messages) {
    if (msg.role === "assistant" && msg.toolCalls && msg.toolCalls.length > 0) {
      out.push({
        role: "assistant",
        content:
          typeof msg.content === "string" && msg.content.length > 0
            ? msg.content
            : null,
        tool_calls: msg.toolCalls.map((tc) => ({
          id: tc.id,
          type: "function",
          function: {
            name: tc.name,
            arguments: tc.argumentsJson,
          },
        })),
      })
    } else if (msg.role === "tool") {
      out.push({
        role: "tool",
        tool_call_id: msg.toolCallId,
        content:
          typeof msg.content === "string"
            ? msg.content
            : JSON.stringify(msg.content),
      })
    } else {
      out.push({
        role: msg.role,
        content: toOpenAIContent(msg.content),
      })
    }
  }
  return out
}

function serializeTools(tools?: ToolDefinition[]) {
  if (!tools || tools.length === 0) return undefined
  return tools.map((tool) => ({
    type: "function" as const,
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
    },
  }))
}

interface OpenAIChunk {
  choices?: Array<{
    delta?: {
      content?: string | null
      tool_calls?: Array<{
        index?: number
        id?: string
        function?: {
          name?: string
          arguments?: string
        }
      }>
    }
    finish_reason?: string | null
  }>
  usage?: {
    prompt_tokens?: number
    completion_tokens?: number
    prompt_tokens_details?: {
      cached_tokens?: number
    }
  }
  error?: {
    message?: string
    code?: number | string
  }
}

export function createOpenAIAdapter(
  options: OpenAIAdapterOptions = {}
): LLMProviderAdapter {
  const provider = options.provider ?? "openai"
  const baseUrl = (
    options.baseUrl ??
    (provider === "openrouter"
      ? "https://openrouter.ai/api/v1"
      : "https://api.openai.com/v1")
  ).replace(/\/+$/, "")

  return {
    provider,
    async *stream(
      request: LLMStreamRequest
    ): AsyncGenerator<StreamEvent, void, unknown> {
      const apiKey = assertUserApiKey(request.apiKey, provider)
      const fetchFn = request.fetchImpl ?? fetch

      const body: Record<string, unknown> = {
        model: request.model,
        messages: serializeMessages(request.systemPrompt, request.messages),
        stream: true,
        stream_options: { include_usage: true },
      }
      const tools = serializeTools(request.tools)
      if (tools) body.tools = tools
      if (typeof request.temperature === "number") {
        body.temperature = request.temperature
      }
      if (typeof request.maxOutputTokens === "number") {
        body.max_tokens = request.maxOutputTokens
      }
      if (request.systemPrompt) {
        const cache = buildPromptPrefixCacheConfig(request.systemPrompt, request.promptCacheKey)
        if (provider === "openai") {
          body.prompt_cache_key = cache.cacheKey
        } else if (provider === "openrouter" && Array.isArray(body.messages) && body.messages[0]?.role === "system") {
          body.messages[0] = {
            role: "system",
            content: [{ type: "text", text: request.systemPrompt, cache_control: cache.openRouterCacheControl }],
          }
        }
      }

      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
        ...(options.extraHeaders ?? {}),
      }
      if (provider === "openrouter") {
        headers["HTTP-Referer"] =
          headers["HTTP-Referer"] ?? "https://ai-teammates.app"
        headers["X-Title"] = headers["X-Title"] ?? "AI Teammates"
      }

      const response = await fetchFn(`${baseUrl}/chat/completions`, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal: request.signal,
      })

      if (!response.ok) {
        const errText = await response.text().catch(() => "")
        throw new ProviderRequestError(
          provider,
          response.status,
          `${provider} returned HTTP ${response.status}${errText ? `: ${errText.slice(0, 300)}` : ""}`
        )
      }

      if (!response.body) {
        throw new ProviderRequestError(
          provider,
          502,
          `${provider} returned an empty response body.`
        )
      }

      const pendingToolCalls = new Map<
        number,
        { id: string; name: string; argumentsJson: string }
      >()
      let finalUsage: TokenUsage | undefined
      let finishReason: "stop" | "tool_calls" | "length" = "stop"

      for await (const frame of parseSseStream(response.body)) {
        const payload = frame.data.trim()
        if (!payload) continue
        if (payload === "[DONE]") break

        let chunk: OpenAIChunk
        try {
          chunk = JSON.parse(payload) as OpenAIChunk
        } catch {
          continue
        }

        if (chunk.error) {
          const code =
            typeof chunk.error.code === "number" ? chunk.error.code : 502
          yield {
            type: "error",
            message: chunk.error.message ?? `${provider} stream error`,
            statusCode: code,
            retryable: code === 429 || code >= 500,
          }
          return
        }

        if (chunk.usage) {
          finalUsage = {
            inputTokens: chunk.usage.prompt_tokens ?? 0,
            outputTokens: chunk.usage.completion_tokens ?? 0,
            ...(chunk.usage.prompt_tokens_details?.cached_tokens !== undefined
              ? {
                  cachedInputTokens:
                    chunk.usage.prompt_tokens_details.cached_tokens,
                }
              : {}),
          }
          yield { type: "usage", usage: finalUsage }
        }

        const choice = chunk.choices?.[0]
        if (!choice) continue

        const delta = choice.delta
        if (delta?.content) {
          yield { type: "text_delta", text: delta.content }
        }

        if (delta?.tool_calls) {
          for (const tc of delta.tool_calls) {
            const idx = tc.index ?? 0
            const existing = pendingToolCalls.get(idx) ?? {
              id: tc.id ?? `call_${idx}`,
              name: tc.function?.name ?? "",
              argumentsJson: "",
            }
            if (tc.id) existing.id = tc.id
            if (tc.function?.name) existing.name = tc.function.name
            const argDelta = tc.function?.arguments ?? ""
            existing.argumentsJson += argDelta
            pendingToolCalls.set(idx, existing)

            yield {
              type: "tool_call_delta",
              index: idx,
              id: tc.id,
              name: tc.function?.name,
              argumentsDelta: argDelta,
            }
          }
        }

        if (choice.finish_reason === "tool_calls") {
          finishReason = "tool_calls"
        } else if (choice.finish_reason === "length") {
          finishReason = "length"
        } else if (choice.finish_reason === "stop") {
          finishReason = "stop"
        }
      }

      if (pendingToolCalls.size > 0) {
        const sorted = [...pendingToolCalls.entries()].sort(
          ([a], [b]) => a - b
        )
        for (const [, tc] of sorted) {
          yield {
            type: "tool_call_complete",
            id: tc.id,
            name: tc.name,
            argumentsJson: tc.argumentsJson || "{}",
          }
        }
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

export const openaiAdapter = createOpenAIAdapter({ provider: "openai" })
export const openrouterAdapter = createOpenAIAdapter({ provider: "openrouter" })
