import { createHash } from "node:crypto"

export interface PromptPrefixCacheConfig {
  cacheKey: string
  openRouterCacheControl: { type: "ephemeral" }
  geminiCacheHeader: Record<string, string>
}

/**
 * Generates a deterministic cache key for a stable system prompt + memory snapshot
 * so multi-step 20-turn loops maximize provider prompt-prefix cache hits.
 */
export function buildPromptPrefixCacheConfig(
  systemPrompt: string,
  explicitKey?: string
): PromptPrefixCacheConfig {
  const digest = createHash("sha256")
    .update(systemPrompt)
    .digest("hex")
    .slice(0, 16)
  const cacheKey = explicitKey ? `${explicitKey}:${digest}` : `prefix:${digest}`

  return {
    cacheKey,
    openRouterCacheControl: { type: "ephemeral" },
    geminiCacheHeader: { "x-goog-cache-key": cacheKey },
  }
}
