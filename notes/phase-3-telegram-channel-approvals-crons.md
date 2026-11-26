# Phase 3 — OpenClaw-Style Telegram Channel

## Prompt 3.1 — Pairing Schema & `/profile` Deep-Link QR Flow
- **Commit:** `feat(telegram): add telegram pairing schema, signed deep-link generator, and profile UI`
- **Migration:** `drizzle/0002_calm_blacklash.sql` (`telegram_connections`, `telegram_pair_tokens`, `telegram_topic_bindings`).
- **Files Added / Changed:** `lib/telegram/pairing.ts`, `actions/telegram.ts`, `components/telegram-pairing-card.tsx`, `app/(account)/profile/page.tsx`, `tests/telegram-pairing.test.mjs`.

## Prompt 3.2 — Webhook Gateway, Forum Topics, Throttled Streaming & Media
- **Commit:** `feat(telegram): add webhook gateway, Forum Topics routing, throttled streaming, and voice/photo support`
- **Files Added / Changed:**
  - `lib/telegram/api.ts` — Native `fetch` Telegram Bot API client + 4,096-character message splitter.
  - `lib/telegram/stream-sink.ts` — `"Thinking..."` placeholder, 1,000ms throttled `editMessageText`, and clean multi-chunk overflow splitting.
  - `lib/telegram/webhook-handler.ts` & `app/api/webhooks/telegram/route.ts` — Constant-time `X-Telegram-Bot-Api-Secret-Token` check (401 on mismatch), `/start`, `/bots`, `/new`, Forum Topic `(chatId, threadId)` binding, voice transcription, and photo attachments.
  - `apps/worker/src/index.ts`, `tests/telegram-webhook.test.mjs`.

## Prompt 3.3 — Human-in-the-Loop Approvals & Proactive Cron Briefings
- **Commit:** `feat(telegram): add interactive tool-approval waitpoints and proactive scheduled cron jobs`
- **Migration:** `drizzle/0003_familiar_hedge_knight.sql` (`pending_approvals`, `scheduled_jobs`).
- **Files Added / Changed:** `lib/telegram/approvals.ts`, `lib/queue/schedule-queue.ts`, `actions/schedules.ts`, `components/schedules-manager.tsx`, `app/(account)/schedules/page.tsx`, `apps/worker/src/index.ts`, `tests/approvals-and-schedules.test.mjs`.
