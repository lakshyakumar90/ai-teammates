# AI Teammates v2 — Engineering Upgrade Notes

Branch: `upgrade` (branched from `main` at `8adafeb`)

This directory documents every phase of the AI Teammates v2 production upgrade executed strictly in order per the implementation plan.

## Phase Index

| Phase | Note | Focus | Drizzle Migrations |
| :--- | :--- | :--- | :--- |
| **Phase 0** | [phase-0-migrations-ci-byok.md](phase-0-migrations-ci-byok.md) | Versioned Drizzle Migrations, GitHub Actions CI, `proxy.ts` Route Protection & AES-256-GCM Postgres BYOK Keys | `0000_yielding_killraven.sql`, `0001_gorgeous_shape.sql` |
| **Phase 1** | [phase-1-from-scratch-llm-agent-loop.md](phase-1-from-scratch-llm-agent-loop.md) | From-Scratch Native-Fetch SSE Parser, OpenAI/OpenRouter/Gemini Adapters & Agentic Tool Loop | — |
| **Phase 2** | [phase-2-bullmq-redis-streams-workers.md](phase-2-bullmq-redis-streams-workers.md) | Self-Hosted BullMQ + Redis Streams Reload-Safe SSE & Sandbox Lease Recovery Cron | — |
| **Phase 3** | [phase-3-telegram-channel-approvals-crons.md](phase-3-telegram-channel-approvals-crons.md) | OpenClaw-Style Telegram Pairing, Webhook Gateway, Forum Topics, Voice/Photo, Approvals & Cron Briefings | `0002_calm_blacklash.sql`, `0003_familiar_hedge_knight.sql` |
| **Phase 4** | [phase-4-mcp-client-local-cli-bridge.md](phase-4-mcp-client-local-cli-bridge.md) | From-Scratch Streamable HTTP JSON-RPC 2.0 MCP Client & Outbound-WebSocket Local CLI Bridge | `0004_fresh_jack_power.sql` |
| **Phase 5** | [phase-5-sandbox-hardening-ui-polish.md](phase-5-sandbox-hardening-ui-polish.md) | Daytona Pre-Warming, Egress CIDR Blocking, Prefix Caching, Product UI, GSAP Landing & Live `/docs` | — |

## Live Documentation
- Accessible in-app at `/docs/17-v2-architecture-upgrade-guide` (`docs/project-notes/17-v2-architecture-upgrade-guide.md`).
