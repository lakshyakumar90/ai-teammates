# Phase 2 — Self-Hosted BullMQ + Redis Streams Durable Workers

## Prompt 2.1 — BullMQ `chat-runs` Worker & Reload-Safe SSE
- **Commit:** `feat(worker): replace managed Trigger.dev chat runs with self-hosted BullMQ and Redis Streams SSE`
- **Files Added / Changed:**
  - `docker-compose.yml` — Persistent Redis 7 service (`redis:7-alpine`).
  - `lib/queue/redis.ts`, `lib/queue/chat-queue.ts` — BullMQ `chat-runs` queue + Redis Streams `XADD MAXLEN ~ 2000` and `XREAD` helpers.
  - `apps/worker/src/index.ts` — Self-hosted BullMQ worker executing `runAgentLoop`, streaming events to Redis Streams, and persisting `worker_runs` metrics to Postgres.
  - `app/api/chats/[chatId]/stream/route.ts` — Authenticated SSE endpoint honoring `Last-Event-ID` for missed-event replay and `XREAD BLOCK 5000` live tailing.
  - `hooks/use-chat-stream.ts`, `actions/chat.ts`.
  - `tests/worker-redis-stream.test.mjs` — Real local `redis-server` integration test verifying mid-stream reload replay and blocking live tailing.

## Prompt 2.2 — Sandbox Lease Timers & 1-Min Recovery Cron
- **Commit:** `feat(worker): migrate sandbox lease expiration and 1-min recovery cron to BullMQ`
- **Files Added / Changed:**
  - `lib/queue/sandbox-queue.ts` — Deduplicated `stop-lease-${leaseId}` delayed jobs and `every: 60000` repeatable recovery scheduler.
  - `lib/sandbox-usage.ts` — Removed `@trigger.dev/sdk` runtime calls; preserved Postgres `userId` PK and 3-minute `stoppingUntil` CAS window.
  - `apps/worker/src/index.ts` — Registered `startSandboxWorker()` and `registerSandboxRecoveryCron()`.
  - `tests/sandbox-lease-bullmq.test.mjs` — Concurrency test verifying zero double-settlement when delayed stop and recovery cron race.
