# Phase 5 — Sandbox Hardening, Product-Grade UI Polish, Landing Page & Docs

## Prompt 5.1 — Daytona Pre-Warming, Egress Hardening & Prompt Prefix Caching
- **Commit:** `perf(sandbox): add optimistic sandbox pre-warming, egress CIDR blocking, and prompt prefix caching`
- **Files Added / Changed:**
  - `actions/sandbox.ts` & `components/sandbox-warmer.tsx` — Idempotent `warmSandbox(botId)` Server Action triggered optimistically on 1:1 `/chats/[chatId]` pages.
  - `lib/daytona-egress.ts` & `lib/daytona.ts` — Blocks `169.254.169.254/32`, `169.254.0.0/16`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, and `100.64.0.0/10` during sandbox initialization.
  - `lib/ai/core/providers/prompt-cache.ts`, `openai.ts`, `gemini.ts` — Deterministic prompt prefix cache keys and OpenRouter `cache_control: { type: "ephemeral" }` markers.
  - `tests/sandbox-hardening.test.mjs`.

## Prompt 5.2 — Product-Grade UI, Shimmer Skeletons, GSAP Landing & Live `/docs`
- **Commits:**
  - `feat(ui): add collapsible tool step timeline, sticky VNC lease bar, and MCP/quota panels`
  - `feat(landing,docs): add GSAP v2 showcase, light/dark theme toggle, engineering notes, and live /docs upgrade guide`
- **Components & Pages:**
  - `components/tool-step-timeline.tsx`, `components/vnc-takeover-bar.tsx`, `components/bot-mcp-panel.tsx`, `components/usage-quota-bar.tsx`, `components/page-shimmer.tsx`, `components/theme-toggle.tsx`, `components/landing-v2-showcase.tsx`.
  - Full-viewport shimmer skeletons (`app/(dashboard)/loading.tsx`, `app/(dashboard)/chats/[chatId]/loading.tsx`, `app/(account)/loading.tsx`).
  - Live `/docs/17-v2-architecture-upgrade-guide` + `notes/` engineering documentation.
  - `tests/upgrade-ui-components.test.tsx`.
