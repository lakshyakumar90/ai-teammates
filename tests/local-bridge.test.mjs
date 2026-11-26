import assert from "node:assert/strict"
import { setTimeout as delay } from "node:timers/promises"
import test from "node:test"
import {
  assertAllowedRepoPath,
  PathTraversalError,
} from "../packages/local-bridge/src/security.ts"
import { connectLocalBridge } from "../packages/local-bridge/src/index.ts"
import {
  createLocalBridgeTools,
  startBridgeRelayServer,
} from "../lib/bridge/relay.ts"

test("assertAllowedRepoPath rejects ../ traversal, sibling prefix collisions, and null bytes", () => {
  const allowed = ["/tmp/allowed-repo"]

  assert.throws(
    () => assertAllowedRepoPath("/tmp/allowed-repo/../../etc/passwd", allowed),
    PathTraversalError
  )
  assert.throws(
    () => assertAllowedRepoPath("/tmp/allowed-repo-evil", allowed),
    PathTraversalError
  )
  assert.throws(
    () => assertAllowedRepoPath("/tmp/allowed-repo\0/foo", allowed),
    PathTraversalError
  )

  const ok = assertAllowedRepoPath("/tmp/allowed-repo/subdir", allowed)
  assert.ok(ok.endsWith("/tmp/allowed-repo/subdir"))
})

test("local_codex_run and local_opencode_run require approval by default", () => {
  const tools = createLocalBridgeTools(async () => ({}))
  assert.equal(tools.local_codex_run.requiresApproval, true)
  assert.equal(tools.local_opencode_run.requiresApproval, true)
  assert.equal(tools.local_git_status.requiresApproval, false)
  assert.equal(tools.local_read_diff.requiresApproval, false)
})

test("outbound WebSocket bridge executes local_git_status through relay on allow-listed repo", async () => {
  const relay = await startBridgeRelayServer(0)
  const token = "bridge_tok_test_123"
  const repoDir = process.cwd()

  const bridge = connectLocalBridge(
    {
      bridgeToken: token,
      serverWsUrl: `ws://127.0.0.1:${relay.port}`,
      allowedDirs: [repoDir],
    },
    { heartbeatMs: 60_000 }
  )

  try {
    for (let i = 0; i < 30 && !relay.isConnected(token); i++) {
      await delay(50)
    }
    assert.equal(relay.isConnected(token), true)

    const result = await relay.invokeTool(token, "local_git_status", {
      repo: repoDir,
    })
    assert.equal(result.exitCode, 0)
    assert.ok(result.stdout.includes("## upgrade"))

    // Verify path traversal is rejected remotely too
    await assert.rejects(
      () => relay.invokeTool(token, "local_git_status", { repo: "/etc" }),
      /Access denied/
    )
  } finally {
    bridge.close()
    await relay.close()
  }
})
