import assert from "node:assert/strict"
import http from "node:http"
import test from "node:test"
import {
  createMcpClient,
  McpClientError,
  mcpToolToExecutable,
} from "../lib/mcp/client.ts"

function startMockMcpServer() {
  const receivedHeaders = []
  const server = http.createServer((req, res) => {
    receivedHeaders.push(req.headers)
    let raw = ""
    req.on("data", (chunk) => {
      raw += chunk
    })
    req.on("end", () => {
      const body = JSON.parse(raw)
      if (body.method === "initialize") {
        res.writeHead(200, {
          "Content-Type": "application/json",
          "Mcp-Session-Id": "sess_mock_1",
        })
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: body.id,
            result: {
              protocolVersion: "2025-03-26",
              serverInfo: { name: "excalidraw-mcp", version: "1.0.0" },
            },
          })
        )
        return
      }
      if (body.method === "tools/list") {
        res.writeHead(200, { "Content-Type": "application/json" })
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: body.id,
            result: {
              tools: [
                {
                  name: "draw_diagram",
                  description: "Render an Excalidraw diagram",
                  inputSchema: {
                    type: "object",
                    properties: { title: { type: "string" } },
                    required: ["title"],
                  },
                },
              ],
            },
          })
        )
        return
      }
      if (body.method === "tools/call") {
        if (body.params?.name === "fail_tool") {
          res.writeHead(200, { "Content-Type": "application/json" })
          res.end(
            JSON.stringify({
              jsonrpc: "2.0",
              id: body.id,
              error: { code: -32602, message: "Invalid diagram spec" },
            })
          )
          return
        }
        if (body.params?.name === "slow_tool") {
          setTimeout(() => {
            res.writeHead(200, { "Content-Type": "application/json" })
            res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, result: {} }))
          }, 500)
          return
        }
        res.writeHead(200, { "Content-Type": "application/json" })
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: body.id,
            result: {
              content: [
                {
                  type: "text",
                  text: `Rendered: ${body.params?.arguments?.title}`,
                },
              ],
            },
          })
        )
        return
      }
      res.writeHead(404)
      res.end()
    })
  })

  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address()
      resolve({
        url: `http://127.0.0.1:${addr.port}/mcp`,
        receivedHeaders,
        close: () => new Promise((r) => server.close(r)),
      })
    })
  })
}

test("MCP client handles initialize, tools/list discovery, tools/call, error payloads, and timeouts", async () => {
  const mock = await startMockMcpServer()
  try {
    const client = createMcpClient({
      url: mock.url,
      authHeader: "secret_mcp_token",
      timeoutMs: 150,
    })

    const init = await client.initialize()
    assert.equal(init.serverInfo.name, "excalidraw-mcp")

    const tools = await client.listTools()
    assert.equal(tools.length, 1)
    assert.equal(tools[0].name, "draw_diagram")

    const { toolKey, tool } = mcpToolToExecutable("Excalidraw", tools[0], client)
    assert.equal(toolKey, "mcp_excalidraw_draw_diagram")

    const callResult = await tool.execute(
      { title: "System Architecture" },
      { step: 1, toolCallId: "tc1" }
    )
    assert.equal(callResult.content[0].text, "Rendered: System Architecture")
    assert.equal(mock.receivedHeaders[0].authorization, "Bearer secret_mcp_token")
    assert.equal(mock.receivedHeaders[1]["mcp-session-id"], "sess_mock_1")

    // Error payload
    await assert.rejects(
      () => client.callTool("fail_tool", {}),
      (err) => err instanceof McpClientError && err.code === -32602
    )

    // Strict timeout
    await assert.rejects(
      () => client.callTool("slow_tool", {}),
      (err) => err instanceof McpClientError && err.code === -32001
    )
  } finally {
    await mock.close()
  }
})
