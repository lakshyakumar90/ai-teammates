import assert from "node:assert/strict"
import test from "node:test"
import {
  BLOCKED_EGRESS_CIDRS,
  buildEgressHardeningScript,
  isBlockedEgressIp,
} from "../lib/daytona-egress.ts"
import { buildPromptPrefixCacheConfig } from "../lib/ai/core/providers/prompt-cache.ts"

test("Daytona egress policy blocks cloud metadata 169.254.169.254 and RFC1918 CIDRs", () => {
  assert.ok(BLOCKED_EGRESS_CIDRS.includes("169.254.169.254/32"))
  assert.ok(BLOCKED_EGRESS_CIDRS.includes("10.0.0.0/8"))
  assert.ok(BLOCKED_EGRESS_CIDRS.includes("172.16.0.0/12"))
  assert.ok(BLOCKED_EGRESS_CIDRS.includes("192.168.0.0/16"))

  const script = buildEgressHardeningScript()
  assert.ok(script.includes("169.254.169.254/32"))
  assert.ok(script.includes("iptables"))

  assert.equal(isBlockedEgressIp("169.254.169.254"), true)
  assert.equal(isBlockedEgressIp("10.0.1.5"), true)
  assert.equal(isBlockedEgressIp("172.20.0.1"), true)
  assert.equal(isBlockedEgressIp("192.168.1.10"), true)
  assert.equal(isBlockedEgressIp("8.8.8.8"), false)
  assert.equal(isBlockedEgressIp("1.1.1.1"), false)
})

test("prompt prefix caching generates deterministic keys and provider markers", () => {
  const c1 = buildPromptPrefixCacheConfig("You are a senior engineer.", "bot:1")
  const c2 = buildPromptPrefixCacheConfig("You are a senior engineer.", "bot:1")
  const c3 = buildPromptPrefixCacheConfig("You are a different bot.", "bot:1")

  assert.equal(c1.cacheKey, c2.cacheKey)
  assert.notEqual(c1.cacheKey, c3.cacheKey)
  assert.deepEqual(c1.openRouterCacheControl, { type: "ephemeral" })
  assert.equal(c1.geminiCacheHeader["x-goog-cache-key"], c1.cacheKey)
})
