# 17 — v2 Architecture Upgrade Guide

> Complete engineering reference for the **AI Teammates v2** production upgrade (Phases 0–5), built from scratch on the `upgrade` branch.

---

## Overview

AI Teammates v2 replaces black-box SDKs and managed workflow dependencies with transparent, self-hosted, production-hardened infrastructure:

| Phase | Upgrade | Key Files |
| :--- | :--- | :--- |
| **Phase 0** | Versioned Drizzle Migrations, CI, Proxy Route Protection & AES-256-GCM Postgres BYOK | `drizzle/`, `.github/workflows/ci.yml`, `proxy.ts`, `lib/ai/user-api-keys.ts` |
| **Phase 1** | From-Scratch Streaming LLM Client & Agentic Tool Loop (No Vercel AI SDK) | `lib/ai/core/sse-parser.ts`, `lib/ai/core/providers/*`, `lib/ai/core/agent-loop.ts` |
| **Phase 2** | Self-Hosted BullMQ + Redis Streams Durable Workers & Sandbox Lease Cron | `apps/worker/src/index.ts`, `lib/queue/*`, `app/api/chats/[chatId]/stream/route.ts` |
| **Phase 3** | OpenClaw-Style Telegram Channel (QR Pairing, Forum Topics, Voice/Photo, Approvals, Crons) | `lib/telegram/*`, `app/api/webhooks/telegram/route.ts`, `app/(account)/schedules/page.tsx` |
| **Phase 4** | From-Scratch JSON-RPC 2.0 MCP Client & Outbound-WebSocket Local CLI Bridge | `lib/mcp/client.ts`, `actions/mcp.ts`, `packages/local-bridge/`, `lib/bridge/relay.ts` |
| **Phase 5** | Daytona Pre-Warming, Egress CIDR Blocking, Prompt Prefix Caching & UI Polish | `actions/sandbox.ts`, `lib/daytona-egress.ts`, `components/tool-step-timeline.tsx`, `components/vnc-takeover-bar.tsx` |

---

## Phase 0 — Migrations, CI & Encrypted Postgres BYOK Keys

- **Versioned Migrations (`drizzle/`):** Replaced ad-hoc `drizzle-kit push` with committed SQL migrations (`0000` baseline through `0004`) and `_journal.json` metadata.
- **GitHub Actions CI (`.github/workflows/ci.yml`):** Automatically runs `pnpm typecheck`, `pnpm lint`, `pnpm test:unit`, and `pnpm test:ui` on pushes and PRs.
- **Route Protection (`proxy.ts`):** Uses Clerk `createRouteMatcher` + `await auth.protect()` for `/dashboard(.*)`, `/chats(.*)`, `/api-keys(.*)`, `/billing(.*)`, `/memory(.*)`, `/profile(.*)`, `/usage(.*)`, `/schedules(.*)`, and internal APIs.
- **AES-256-GCM BYOK Keys (`user_provider_keys`):** Encrypts user API keys with `CONNECTION_ENCRYPTION_KEY` and per-user/provider AAD (`byok:<userId>:<provider>`), eliminating Clerk Backend API rate-limit bottlenecks on hot turns while keeping automatic read-fallback + backfill for legacy users.

## Phase 1 — From-Scratch Streaming LLM Client & Agentic Loop

- **Pure SSE Parser (`lib/ai/core/sse-parser.ts`):** `AsyncGenerator` over `ReadableStream<Uint8Array>` with `TextDecoder({ stream: true })`, handling split multi-byte UTF-8 frames, CRLF/LF delimiters, and `[DONE]` sentinels.
- **Raw Provider Adapters (`lib/ai/core/providers/`):** Native `fetch` adapters for OpenAI, OpenRouter, and Gemini requiring user-supplied BYOK keys (zero `process.env` fallback).
- **Agentic Loop (`lib/ai/core/agent-loop.ts`):** Multi-step `while` engine supporting Zod argument validation, serialized X11 promise queues, SHA-256 scroll-loop detection, human-in-the-loop `requiresApproval` waitpoints, and single-stream Bot A -> Bot B handoffs capped at 1 transfer per turn.

## Phase 2 — Self-Hosted BullMQ + Redis Streams Workers

- **Durable Chat Worker (`apps/worker/src/index.ts`):** Consumes `chat-runs` jobs, runs `runAgentLoop`, appends every `StreamEvent` to Redis Streams (`XADD chat:stream:<runId> MAXLEN ~ 2000`), and persists token/duration metrics to Postgres.
- **Reload-Safe SSE (`app/api/chats/[chatId]/stream/route.ts`):** Accepts `Last-Event-ID`, replays missed events via `XREAD`, and tails live chunks via `XREAD BLOCK 5000`.
- **Sandbox Lease Timers (`lib/queue/sandbox-queue.ts`):** Migrates delayed lease stops (`stop-lease-<leaseId>`) and 1-minute expired-lease recovery cron to BullMQ while preserving the Postgres `userId` PK and 3-minute `stoppingUntil` CAS lock.

## Phase 3 — OpenClaw-Style Telegram Channel

- **Secure Pairing (`lib/telegram/pairing.ts`, `/profile`):** Generates 5-minute single-use deep links (`https://t.me/<bot>?start=<token>`) with QR codes, storing only the SHA-256 hash in `telegram_pair_tokens`.
- **Webhook Gateway (`app/api/webhooks/telegram/route.ts`):** Strictly verifies `X-Telegram-Bot-Api-Secret-Token` via `timingSafeEqual`, routes Forum Topics `(chatId, threadId)` via `telegram_topic_bindings`, transcribes voice notes, attaches photos, and streams replies via 1,000ms throttled edits with 4,096-character splitting.
- **Approvals & Proactive Crons (`pending_approvals`, `scheduled_jobs`, `/schedules`):** Pauses destructive tools with Telegram Inline Keyboards (`Approve` / `Reject`), resumes via `callback_query`, and syncs user cron digests to BullMQ repeatable jobs.

## Phase 4 — From-Scratch MCP Client & Local CLI Bridge

- **Streamable HTTP MCP Client (`lib/mcp/client.ts`):** JSON-RPC 2.0 `initialize`, `tools/list`, and `tools/call` with encrypted per-bot Bearer headers (`bot_mcp_servers`) and strict 30-second timeouts.
- **Local CLI Bridge (`packages/local-bridge/`):** Standalone outbound-WebSocket CLI (`pnpm bridge:start`) exposing `local_codex_run`, `local_opencode_run`, `local_git_status`, and `local_read_diff` with strict `allowedDirs` canonical path allow-listing, `shell: false`, 5-minute timeouts, and `requiresApproval: true` for mutating runs.

## Phase 5 — Sandbox Hardening & Product-Grade UI Polish

- **Optimistic Pre-Warming & Egress Blocking:** `warmSandbox(botId)` warms 1:1 sandboxes on page open; `lib/daytona-egress.ts` blocks `169.254.169.254/32` and RFC1918 CIDRs; `lib/ai/core/providers/prompt-cache.ts` attaches deterministic prefix cache headers/markers.
- **Product-Grade UI:** Collapsible `ToolStepTimeline`, sticky `VncTakeoverBar`, per-bot `BotMcpPanel`, `UsageQuotaBar`, full-viewport `PageShimmer` skeletons, and GSAP + ScrollTrigger landing showcase.

---

### Related Guides
- [03 — Architecture & Design Decisions](/docs/03-architecture-and-design-decisions)
- [06 — Database & Data Models](/docs/06-database-and-data-models)
- [07 — Authentication & Security](/docs/07-authentication-and-security)
- [08 — API & Realtime Workflows](/docs/08-api-and-realtime-workflows)
