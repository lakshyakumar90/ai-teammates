# Phase 0 — Engineering Hygiene, Migrations & Postgres BYOK Keys

## Prompt 0.1 — Versioned Drizzle Migrations, GitHub Actions CI & Proxy Protection
- **Commit:** `chore(ci): add versioned drizzle migrations, github actions ci, and proxy route protection`
- **Files Changed:**
  - `drizzle.config.ts`, `drizzle/0000_yielding_killraven.sql`, `drizzle/meta/_journal.json`, `drizzle/meta/0000_snapshot.json`
  - `.github/workflows/ci.yml` (runs `pnpm install --frozen-lockfile`, `pnpm typecheck`, `pnpm lint`, `pnpm test:unit`, `pnpm test:ui`)
  - `proxy.ts` (explicit `createRouteMatcher` + `await auth.protect()` for `/(dashboard)` and `/(account)` routes)
  - `tests/resolve-ts.mjs`, `package.json`, `pnpm-workspace.yaml`, `eslint.config.mjs`, `README.md`
- **Verification:** `pnpm typecheck` (0 errors), `pnpm lint` (0 errors), `pnpm test:unit` (77/77 passed), `pnpm test:ui` (29/29 passed).

## Prompt 0.2 — AES-256-GCM Encrypted Postgres BYOK Keys
- **Commit:** `feat(security): migrate BYOK provider keys from Clerk metadata to AES-GCM encrypted Postgres`
- **Migration:** `drizzle/0001_gorgeous_shape.sql` (`user_provider_keys` composite PK `(user_id, provider)` with `encrypted_key`, `key_last4`, `updated_at`)
- **Files Changed:**
  - `lib/db/schema.ts`, `lib/ai/user-api-keys.ts`, `actions/api-keys.ts`
  - `tests/byok-crypto.test.mjs`, `tests/api-key-actions.test.tsx`
- **Security & Performance:** Keys are encrypted with `lib/connection-crypto.ts` using per-user/provider AAD (`byok:<userId>:<provider>`). Hot turns resolve directly from Postgres without calling Clerk's Backend API; legacy Clerk `privateMetadata.providerApiKeys` are transparently read-fallback and backfilled on first read.
- **Verification:** `tests/byok-crypto.test.mjs` (4/4 passed), `pnpm test:unit` (81/81 passed), `pnpm test:ui` (29/29 passed).
