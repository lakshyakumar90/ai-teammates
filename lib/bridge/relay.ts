import { nanoid } from "nanoid"
import { WebSocketServer, type WebSocket } from "ws"
import { z } from "zod"
import type { ExecutableTool } from "../ai/core/agent-loop"

export interface BridgeRelayHandle {
  port: number
  isConnected: (bridgeToken: string) => boolean
  invokeTool: (
    bridgeToken: string,
    method: string,
    params: Record<string, unknown>,
    timeoutMs?: number
  ) => Promise<unknown>
  close: () => Promise<void>
}

export function startBridgeRelayServer(
  port = Number(process.env.BRIDGE_RELAY_PORT || 4100)
): Promise<BridgeRelayHandle> {
  return new Promise((resolve, reject) => {
    const sockets = new Map<string, WebSocket>()
    const pending = new Map<
      string,
      {
        resolve: (value: unknown) => void
        reject: (err: Error) => void
        timer: NodeJS.Timeout
      }
    >()

    const wss = new WebSocketServer({ port, host: "127.0.0.1" })

    wss.on("connection", (ws, req) => {
      const authHeader = req.headers.authorization || ""
      const token = authHeader.replace(/^Bearer\s+/i, "").trim()
      if (!token) {
        ws.close(1008, "Missing bridgeToken")
        return
      }
      sockets.set(token, ws)

      ws.on("message", (raw) => {
        let msg: {
          id?: string
          result?: unknown
          error?: { message?: string }
        }
        try {
          msg = JSON.parse(raw.toString("utf8"))
        } catch {
          return
        }
        if (msg.id && pending.has(msg.id)) {
          const entry = pending.get(msg.id)!
          pending.delete(msg.id)
          clearTimeout(entry.timer)
          if (msg.error) {
            entry.reject(new Error(msg.error.message || "Bridge error"))
          } else {
            entry.resolve(msg.result)
          }
        }
      })

      ws.on("close", () => {
        if (sockets.get(token) === ws) {
          sockets.delete(token)
        }
      })
    })

    wss.on("error", reject)
    wss.on("listening", () => {
      const addr = wss.address()
      const boundPort = typeof addr === "object" && addr ? addr.port : port
      resolve({
        port: boundPort,
        isConnected(token) {
          const ws = sockets.get(token)
          return Boolean(ws && ws.readyState === ws.OPEN)
        },
        invokeTool(token, method, params, timeoutMs = 300_000) {
          const ws = sockets.get(token)
          if (!ws || ws.readyState !== ws.OPEN) {
            return Promise.reject(
              new Error(
                "Local bridge is not connected. Start it with `pnpm bridge:start`."
              )
            )
          }
          const id = nanoid()
          return new Promise((res, rej) => {
            const timer = setTimeout(() => {
              pending.delete(id)
              rej(new Error(`Bridge tool "${method}" timed out`))
            }, timeoutMs)
            pending.set(id, { resolve: res, reject: rej, timer })
            ws.send(JSON.stringify({ jsonrpc: "2.0", id, method, params }))
          })
        },
        close() {
          for (const [, entry] of pending) {
            clearTimeout(entry.timer)
            entry.reject(new Error("Bridge relay closed"))
          }
          pending.clear()
          return new Promise((res) => wss.close(() => res()))
        },
      })
    })
  })
}

export function createLocalBridgeTools(
  invoke: (method: string, params: Record<string, unknown>) => Promise<unknown>
): Record<string, ExecutableTool<any>> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const repoSchema = z.object({ repo: z.string().min(1) })
  const repoPromptSchema = z.object({
    repo: z.string().min(1),
    prompt: z.string().min(1),
  })

  return {
    local_git_status: {
      definition: {
        name: "local_git_status",
        description: "Inspect git status on an allow-listed local repository.",
        parameters: {
          type: "object",
          properties: { repo: { type: "string", description: "Absolute repo path" } },
          required: ["repo"],
        },
      },
      schema: repoSchema,
      requiresApproval: false,
      execute: (args) => invoke("local_git_status", args),
    },
    local_read_diff: {
      definition: {
        name: "local_read_diff",
        description: "Read git diff on an allow-listed local repository.",
        parameters: {
          type: "object",
          properties: { repo: { type: "string", description: "Absolute repo path" } },
          required: ["repo"],
        },
      },
      schema: repoSchema,
      requiresApproval: false,
      execute: (args) => invoke("local_read_diff", args),
    },
    local_codex_run: {
      definition: {
        name: "local_codex_run",
        description:
          "Invoke local Codex CLI on an allow-listed repository (requires human approval).",
        parameters: {
          type: "object",
          properties: {
            repo: { type: "string" },
            prompt: { type: "string" },
          },
          required: ["repo", "prompt"],
        },
      },
      schema: repoPromptSchema,
      requiresApproval: true,
      execute: (args) => invoke("local_codex_run", args),
    },
    local_opencode_run: {
      definition: {
        name: "local_opencode_run",
        description:
          "Invoke local OpenCode CLI on an allow-listed repository (requires human approval).",
        parameters: {
          type: "object",
          properties: {
            repo: { type: "string" },
            prompt: { type: "string" },
          },
          required: ["repo", "prompt"],
        },
      },
      schema: repoPromptSchema,
      requiresApproval: true,
      execute: (args) => invoke("local_opencode_run", args),
    },
  }
}
