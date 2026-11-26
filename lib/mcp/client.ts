import { and, eq } from "drizzle-orm"
import type { ExecutableTool } from "../ai/core/agent-loop"
import type { JSONSchemaProperty, ToolDefinition } from "../ai/core/types"
import { decryptConnection } from "../connection-crypto"
import { db } from "../db/client"
import { botMcpServers } from "../db/schema"

export const MCP_DEFAULT_TIMEOUT_MS = 30_000

export interface McpClientOptions {
  url: string
  authHeader?: string
  headers?: Record<string, string>
  timeoutMs?: number
  fetchImpl?: typeof fetch
}

export interface McpToolSchema {
  name: string
  description?: string
  inputSchema?: {
    type?: string
    properties?: Record<string, JSONSchemaProperty>
    required?: string[]
  }
}

export interface JsonRpcError {
  code: number
  message: string
  data?: unknown
}

interface JsonRpcResponse<T> {
  jsonrpc: "2.0"
  id: string | number | null
  result?: T
  error?: JsonRpcError
}

export class McpClientError extends Error {
  readonly code: number

  constructor(message: string, code = -32000) {
    super(message)
    this.name = "McpClientError"
    this.code = code
  }
}

export function createMcpClient(options: McpClientOptions) {
  const fetchFn = options.fetchImpl ?? fetch
  const timeoutMs = options.timeoutMs ?? MCP_DEFAULT_TIMEOUT_MS
  let nextId = 1
  let sessionId: string | null = null

  async function rpc<T>(
    method: string,
    params?: Record<string, unknown>
  ): Promise<T> {
    const id = nextId++
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      ...(options.headers ?? {}),
    }
    if (options.authHeader) {
      headers.Authorization = options.authHeader.includes(" ")
        ? options.authHeader
        : `Bearer ${options.authHeader}`
    }
    if (sessionId) {
      headers["Mcp-Session-Id"] = sessionId
    }

    try {
      const response = await fetchFn(options.url, {
        method: "POST",
        headers,
        body: JSON.stringify({
          jsonrpc: "2.0",
          id,
          method,
          ...(params ? { params } : {}),
        }),
        signal: controller.signal,
      })

      const returnedSession = response.headers.get("mcp-session-id")
      if (returnedSession) sessionId = returnedSession

      if (!response.ok) {
        const text = await response.text().catch(() => "")
        throw new McpClientError(
          `MCP HTTP ${response.status} on ${method}${text ? `: ${text.slice(0, 200)}` : ""}`,
          response.status
        )
      }

      const payload = (await response.json()) as JsonRpcResponse<T>
      if (payload.error) {
        throw new McpClientError(
          `MCP JSON-RPC error (${payload.error.code}): ${payload.error.message}`,
          payload.error.code
        )
      }
      return payload.result as T
    } catch (err) {
      if (err instanceof McpClientError) throw err
      if (err instanceof Error && err.name === "AbortError") {
        throw new McpClientError(
          `MCP request "${method}" timed out after ${timeoutMs}ms`,
          -32001
        )
      }
      throw new McpClientError(
        err instanceof Error ? err.message : `MCP request "${method}" failed`
      )
    } finally {
      clearTimeout(timer)
    }
  }

  return {
    async initialize() {
      return rpc<{
        protocolVersion: string
        capabilities?: Record<string, unknown>
        serverInfo?: { name: string; version: string }
      }>("initialize", {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: "ai-teammates", version: "2.0.0" },
      })
    },

    async listTools(): Promise<McpToolSchema[]> {
      const res = await rpc<{ tools?: McpToolSchema[] }>("tools/list", {})
      return Array.isArray(res?.tools) ? res.tools : []
    },

    async callTool(name: string, args: Record<string, unknown>) {
      return rpc<{
        content?: Array<{ type: string; text?: string; [k: string]: unknown }>
        isError?: boolean
      }>("tools/call", {
        name,
        arguments: args,
      })
    },
  }
}

export function sanitizeMcpSegment(input: string): string {
  return (
    input
      .toLowerCase()
      .replace(/[^a-z0-9_]+/g, "_")
      .replace(/^_+|_+$/g, "") || "server"
  )
}

export function mcpToolToExecutable(
  serverName: string,
  schema: McpToolSchema,
  client: ReturnType<typeof createMcpClient>
): { toolKey: string; tool: ExecutableTool<Record<string, unknown>> } {
  const toolKey = `mcp_${sanitizeMcpSegment(serverName)}_${sanitizeMcpSegment(schema.name)}`
  const definition: ToolDefinition = {
    name: toolKey,
    description:
      schema.description ?? `MCP tool "${schema.name}" from ${serverName}`,
    parameters: {
      type: "object",
      properties: schema.inputSchema?.properties ?? {},
      ...(schema.inputSchema?.required
        ? { required: schema.inputSchema.required }
        : {}),
    },
  }

  return {
    toolKey,
    tool: {
      definition,
      async execute(args) {
        return client.callTool(schema.name, args)
      },
    },
  }
}

export async function discoverBotMcpTools(
  botId: string
): Promise<Record<string, ExecutableTool<Record<string, unknown>>>> {
  const servers = await db
    .select()
    .from(botMcpServers)
    .where(and(eq(botMcpServers.botId, botId), eq(botMcpServers.enabled, true)))

  const discovered: Record<string, ExecutableTool<Record<string, unknown>>> = {}

  for (const server of servers) {
    try {
      let authHeader: string | undefined
      if (server.encryptedAuthHeader) {
        const decrypted = decryptConnection<{ header: string }>(
          server.encryptedAuthHeader,
          `mcp:${server.botId}:${server.id}`
        )
        authHeader = decrypted.header
      }
      const client = createMcpClient({ url: server.url, authHeader })
      await client.initialize()
      const schemas = await client.listTools()
      for (const schema of schemas) {
        const { toolKey, tool } = mcpToolToExecutable(
          server.name,
          schema,
          client
        )
        discovered[toolKey] = tool
      }
    } catch (err) {
      console.warn(
        `[mcp] skipping server "${server.name}" for bot ${botId}:`,
        err instanceof Error ? err.message : err
      )
    }
  }

  return discovered
}
