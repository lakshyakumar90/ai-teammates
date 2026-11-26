export type MessageRole = "system" | "user" | "assistant" | "tool"

export interface ImageContentPart {
  type: "image"
  mimeType: string
  /** Base64-encoded image data (without data: prefix) or HTTPS URL */
  data: string
}

export interface TextContentPart {
  type: "text"
  text: string
}

export type ContentPart = TextContentPart | ImageContentPart

export interface ToolCall {
  id: string
  name: string
  argumentsJson: string
}

export interface Message {
  role: MessageRole
  content: string | ContentPart[]
  /** Present on assistant messages that invoked tools */
  toolCalls?: ToolCall[]
  /** Present on role === "tool" messages */
  toolCallId?: string
  toolName?: string
}

export interface JSONSchemaProperty {
  type: string
  description?: string
  enum?: string[]
  items?: JSONSchemaProperty
  properties?: Record<string, JSONSchemaProperty>
  required?: string[]
  additionalProperties?: boolean
}

export interface ToolDefinition {
  name: string
  description: string
  parameters: {
    type: "object"
    properties: Record<string, JSONSchemaProperty>
    required?: string[]
    additionalProperties?: boolean
  }
}

export interface TokenUsage {
  inputTokens: number
  outputTokens: number
  cachedInputTokens?: number
}

export type StreamEvent =
  | { type: "text_delta"; text: string }
  | {
      type: "tool_call_delta"
      index: number
      id?: string
      name?: string
      argumentsDelta: string
    }
  | {
      type: "tool_call_complete"
      id: string
      name: string
      argumentsJson: string
    }
  | {
      type: "tool_result"
      toolCallId: string
      toolName: string
      result: unknown
      durationMs: number
      isError?: boolean
    }
  | {
      type: "bot_switch"
      fromBotId: string
      toBotId: string
      toBotName: string
      reason?: string
    }
  | {
      type: "approval_required"
      approvalId: string
      toolName: string
      args: Record<string, unknown>
    }
  | {
      type: "usage"
      usage: TokenUsage
    }
  | {
      type: "done"
      finishReason: "stop" | "tool_calls" | "length" | "approval_paused" | "max_steps"
      usage?: TokenUsage
    }
  | {
      type: "error"
      message: string
      statusCode?: number
      retryable?: boolean
    }

export interface LLMStreamRequest {
  apiKey: string
  model: string
  systemPrompt?: string
  messages: Message[]
  tools?: ToolDefinition[]
  temperature?: number
  maxOutputTokens?: number
  signal?: AbortSignal
  /** Optional stable cache key/marker for provider prompt prefix caching */
  promptCacheKey?: string
  /** Injectable fetch for unit testing */
  fetchImpl?: typeof fetch
}

export interface LLMProviderAdapter {
  readonly provider: "openai" | "openrouter" | "gemini"
  stream(request: LLMStreamRequest): AsyncGenerator<StreamEvent, void, unknown>
}

export class ProviderRequestError extends Error {
  readonly statusCode: number
  readonly retryable: boolean
  readonly provider: string

  constructor(
    provider: string,
    statusCode: number,
    message: string,
    retryable = statusCode === 429 || statusCode >= 500
  ) {
    super(message)
    this.name = "ProviderRequestError"
    this.provider = provider
    this.statusCode = statusCode
    this.retryable = retryable
  }
}

export function assertUserApiKey(apiKey: string, provider: string): string {
  if (typeof apiKey !== "string" || !apiKey.trim()) {
    throw new ProviderRequestError(
      provider,
      401,
      `Missing user-supplied API key for ${provider}. Server environment fallback is disabled.`,
      false
    )
  }
  return apiKey.trim()
}
