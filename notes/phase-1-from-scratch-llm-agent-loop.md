# Phase 1 — From-Scratch Streaming LLM Client & Agentic Tool Loop

## Prompt 1.1 — Raw Native-Fetch SSE Parser & Provider Adapters
- **Commit:** `feat(ai-core): build from-scratch SSE parser and raw OpenAI/OpenRouter/Gemini streaming adapters`
- **Files Added:**
  - `lib/ai/core/types.ts` — Normalized `Message`, `ToolDefinition`, `StreamEvent`, `LLMProviderAdapter`, and strict `assertUserApiKey()` (zero `process.env` fallback).
  - `lib/ai/core/sse-parser.ts` — Pure `AsyncGenerator` over `ReadableStream<Uint8Array>` with streaming `TextDecoder`, multi-byte UTF-8 boundary handling, CRLF/LF splitting, and `[DONE]` sentinel support.
  - `lib/ai/core/providers/openai.ts` — OpenAI & OpenRouter `/chat/completions` streaming with `stream_options: { include_usage: true }`.
  - `lib/ai/core/providers/gemini.ts` — Gemini `streamGenerateContent?alt=sse` streaming with `x-goog-api-key` and `functionDeclarations`.
  - `tests/ai-core-providers.test.mjs` (5/5 passed).

## Prompt 1.2 — Multi-Step Agentic Tool Loop & Single-Stream Bot Handoff
- **Commit:** `feat(ai-core): implement from-scratch multi-step tool loop and single-stream bot handoff`
- **Files Added:**
  - `lib/ai/core/agent-loop.ts` — `runAgentLoop()` with Zod argument validation, JSON parse error recovery, serialized X11 promise queue, SHA-256 scroll-loop breaker, `requiresApproval` waitpoints, `beforeStep` hook, and single-stream Bot A -> Bot B handoff capped at 1 transfer with tool restriction to `["readMemory", "writeMemory"]`.
  - `tests/agent-loop.test.mjs` (5/5 passed).
