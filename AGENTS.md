# Cakebase Orchestration & Engineering Rules (Neon High)

- **Role:** You are the Architect & Orchestrator. Decompose each phase plan in `plans/` into parallel, non-overlapping workspace package tasks and delegate implementation to `@worker` subagents.
- **Verification Gate:** After `@worker` finishes, inspect diffs, run workspace-wide `bun test`, `bun run typecheck` (`bun check -b`), `bun lint`, `bun fmt --check`, and `bun compile` (`bun run build:binary`), and bounce any failures back to `@worker` with the exact compiler/test output.
- **Non-Negotiables:**
  - **Zero Bun Forking:** Never patch Bun's source. Upgrading Bun must remain a 1-line version bump in CI.
  - **Bun 1.5 Native First:** Use Bun's built-in `bun check`, `bun lint`, `bun fmt`, `bun compile` (AOT), `Bun.markdown`, `Bun.YAML`, `Bun.TOML`, `Bun.SQL`, `Bun.s3`, `Bun.redis`, `Bun.password`, `Bun.Image`, and `bun:sqlite` instead of pulling in external tooling (`typescript`, `oxlint`, `turbo`, `prettier`, `marked`).
  - **Dual-Mode Engine:** `createCakebase()` is the composable library API; the `cakebase` CLI binary is a thin wrapper around it. Both compile cleanly into a single executable with embedded Admin UI assets.
  - **3-File Local SQLite:** Split local SQLite into `app.db`, `queue.db`, and `logs.db` (all in WAL mode) to eliminate write contention.
  - **Hard MCP Kill Switches:** `MCP_DEV_ENABLED=false` and `MCP_PROD_ENABLED=false` by default. Dev MCP is hard-blocked in `NODE_ENV=production`.
  - **First-Class Context:** `tenantId` and `branch` are mandatory request context primitives propagated across DB, storage, queues, auth, and logs.
  - **Leak-Proof Branches:** Non-`main` branches trap outbound emails/webhooks into an internal sink and disable recurring cron schedules by default.
