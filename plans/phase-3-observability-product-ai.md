# Phase 3: Observability, Alerts, Product Layer & AI-Native

## Goal

Hot/cold OTel logging & analytics, automated alerting with OpenFeature flag rollbacks, i18n/Tours, AI Gateway, and Dual-Mode MCP.

## Parallel Workstreams

1. **Observability, Alerts & Optional Parquet (`packages/observability`, optional `addons/analytics-rs`):**
   - OTLP ingestion (`/v1/otlp/logs`, `/v1/otlp/traces`) + browser `sendBeacon` + pre-storage PII scrubbing.
   - Hot tier (`logs.db` + SSE live tail via `Bun.serve` / `Bun.redis` PubSub) + optional cold Parquet/DataFusion `napi-rs` addon.
   - Alert engine: real-time stream rules + scheduled SQL threshold rules with cooldowns, Slack/Webhook/RPC actions, and **auto-rollback OpenFeature flag** action.
2. **Product Layer (`packages/product`):**
   - OpenFeature OFREP (`/ofrep/v1/evaluate/flags`) + SSE invalidation + `/v1/events/track` + branch-scoped flag overrides + cohort-to-branch routing.
   - i18n namespaces, fallback chains, ETag bundles, dev missing-key capture.
   - Userlane-style tours reusing the flag targeting engine and i18n store.
3. **AI Gateway & Dual-Mode MCP (`packages/ai`):**
   - AI Gateway: provider routing/fallbacks (Gemini, Claude, OpenAI, local), tenant token metering + hard budget caps, versioned prompts.
   - `@modelcontextprotocol/sdk` Dev MCP (`/_mcp/dev`, `cakebase mcp stdio`): schema inspection, dry-run migrations, branch create/diff/delete, log tailing, DLQ replay, dashboard generation.
   - Prod MCP (`/_mcp/v1`): opt-in collections/RPCs, OAuth/JWT + RLS, `read`/`write`/`destructive` risk tags, HITL approval via durable `step.waitForEvent`.

## Exit Criteria

- Triggering a 5xx spike in a test fires an alert and flips an OpenFeature flag to `false`.
- Dev MCP (`cakebase mcp stdio`) creates a branch, inspects schema, and deletes the branch cleanly.
