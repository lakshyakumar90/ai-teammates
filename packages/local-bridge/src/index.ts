import { readFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import WebSocket from "ws"
import { executeLocalBridgeTool, type BridgeToolName } from "./tools"

export interface LocalBridgeConfig {
  bridgeToken: string
  serverWsUrl: string
  allowedDirs: string[]
}

export function loadBridgeConfig(
  configPath = path.join(os.homedir(), ".ai-teammates-bridge.json")
): LocalBridgeConfig {
  const raw = readFileSync(configPath, "utf8")
  const parsed = JSON.parse(raw) as Partial<LocalBridgeConfig>
  if (!parsed.bridgeToken || !parsed.serverWsUrl || !Array.isArray(parsed.allowedDirs)) {
    throw new Error(
      `Invalid bridge config at ${configPath}. Required: bridgeToken, serverWsUrl, allowedDirs[].`
    )
  }
  return {
    bridgeToken: parsed.bridgeToken,
    serverWsUrl: parsed.serverWsUrl,
    allowedDirs: parsed.allowedDirs,
  }
}

export function connectLocalBridge(
  config: LocalBridgeConfig,
  options: { maxReconnectDelayMs?: number; heartbeatMs?: number } = {}
) {
  const maxDelay = options.maxReconnectDelayMs ?? 30_000
  const heartbeatMs = options.heartbeatMs ?? 25_000

  let ws: WebSocket | null = null
  let reconnectAttempt = 0
  let stopped = false
  let heartbeatTimer: NodeJS.Timeout | null = null
  let reconnectTimer: NodeJS.Timeout | null = null

  function connect() {
    if (stopped) return
    ws = new WebSocket(config.serverWsUrl, {
      headers: {
        Authorization: `Bearer ${config.bridgeToken}`,
      },
    })

    ws.on("open", () => {
      reconnectAttempt = 0
      console.info(`[local-bridge] connected to ${config.serverWsUrl}`)
      heartbeatTimer = setInterval(() => {
        if (ws && ws.readyState === WebSocket.OPEN) {
          ws.ping()
        }
      }, heartbeatMs)
    })

    ws.on("message", async (rawData) => {
      let req: {
        jsonrpc?: string
        id?: string | number
        method?: string
        params?: Record<string, unknown>
      }
      try {
        req = JSON.parse(rawData.toString("utf8"))
      } catch {
        return
      }
      if (req.jsonrpc !== "2.0" || req.id === undefined || !req.method) return

      try {
        const result = await executeLocalBridgeTool(
          req.method as BridgeToolName,
          req.params ?? {},
          config.allowedDirs,
          {
            onChunk: (stream, chunk) => {
              if (ws && ws.readyState === WebSocket.OPEN) {
                ws.send(
                  JSON.stringify({
                    jsonrpc: "2.0",
                    method: "bridge/chunk",
                    params: { requestId: req.id, stream, chunk },
                  })
                )
              }
            },
          }
        )
        ws?.send(
          JSON.stringify({
            jsonrpc: "2.0",
            id: req.id,
            result,
          })
        )
      } catch (err) {
        ws?.send(
          JSON.stringify({
            jsonrpc: "2.0",
            id: req.id,
            error: {
              code: -32000,
              message: err instanceof Error ? err.message : "Bridge tool error",
            },
          })
        )
      }
    })

    ws.on("close", () => {
      if (heartbeatTimer) {
        clearInterval(heartbeatTimer)
        heartbeatTimer = null
      }
      if (stopped) return
      const delayMs = Math.min(maxDelay, 1000 * 2 ** reconnectAttempt)
      reconnectAttempt += 1
      console.warn(
        `[local-bridge] disconnected; reconnecting in ${delayMs}ms...`
      )
      reconnectTimer = setTimeout(connect, delayMs)
    })

    ws.on("error", (err) => {
      console.error("[local-bridge] websocket error:", err.message)
    })
  }

  connect()

  return {
    close() {
      stopped = true
      if (heartbeatTimer) clearInterval(heartbeatTimer)
      if (reconnectTimer) clearTimeout(reconnectTimer)
      ws?.close()
    },
  }
}

if (
  process.argv[1] &&
  process.argv[1].endsWith("packages/local-bridge/src/index.ts")
) {
  const config = loadBridgeConfig()
  const handle = connectLocalBridge(config)
  process.on("SIGINT", () => {
    handle.close()
    process.exit(0)
  })
  process.on("SIGTERM", () => {
    handle.close()
    process.exit(0)
  })
}
