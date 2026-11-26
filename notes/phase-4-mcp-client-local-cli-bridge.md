# Phase 4 — From-Scratch MCP Client & Local OpenCode / Codex CLI Bridge

## Prompt 4.1 — Streamable HTTP JSON-RPC 2.0 MCP Client
- **Commit:** `feat(mcp): build from-scratch Streamable HTTP JSON-RPC 2.0 MCP client for bots`
- **Migration:** `drizzle/0004_fresh_jack_power.sql` (`bot_mcp_servers` with AES-256-GCM encrypted `encrypted_auth_header`).
- **Files Added / Changed:** `lib/mcp/client.ts`, `actions/mcp.ts`, `apps/worker/src/index.ts`, `tests/mcp-client.test.mjs` (tested against a real local HTTP JSON-RPC 2.0 mock server covering `initialize`, `tools/list`, `tools/call`, error payloads, and strict timeouts).

## Prompt 4.2 — Local OpenCode & Codex CLI Outbound-WebSocket Bridge
- **Commit:** `feat(bridge): add outbound-WebSocket local bridge for OpenCode and Codex CLI with path allow-listing`
- **Files Added / Changed:**
  - `packages/local-bridge/src/security.ts` — Canonical `realpathSync` + `path.sep` allow-list guard blocking `../` traversal, sibling prefix collisions, and null bytes.
  - `packages/local-bridge/src/tools.ts` — Shell-free (`shell: false`) `child_process.spawn` runners for `local_codex_run`, `local_opencode_run`, `local_git_status`, and `local_read_diff` with 5-minute hard timeout.
  - `packages/local-bridge/src/index.ts` — Outbound WebSocket CLI (`pnpm bridge:start`) with exponential-backoff reconnect and heartbeat pings.
  - `lib/bridge/relay.ts` — WebSocket relay server + `createLocalBridgeTools()` marking `local_codex_run` and `local_opencode_run` as `requiresApproval: true`.
  - `tests/local-bridge.test.mjs` — Live WebSocket relay + outbound bridge execution test.
