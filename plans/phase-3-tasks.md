# Phase 3 Tasks — Exact File Ownership & Shared Contracts

## Workstream 3A: Observability, Alerts & Optional Parquet (`packages/observability/**`, `packages/server/src/routes/observability.ts`, `addons/analytics-rs/**`)

- **Owner:** Worker 3A
- **Files:**
  - `packages/observability/src/pii.ts`
  - `packages/observability/src/store.ts`
  - `packages/observability/src/stream.ts`
  - `packages/observability/src/cold.ts`
  - `packages/observability/src/alerts.ts`
  - `packages/observability/src/index.ts`
  - `packages/observability/test/*.test.ts`
  - `packages/server/src/routes/observability.ts`
  - `addons/analytics-rs/Cargo.toml`
  - `addons/analytics-rs/package.json`
  - `addons/analytics-rs/src/lib.rs`

## Workstream 3B: Product Layer — OpenFeature OFREP, i18n & Tours (`packages/product/**`, `packages/server/src/routes/product.ts`)

- **Owner:** Worker 3B
- **Files:**
  - `packages/product/src/targeting.ts`
  - `packages/product/src/flags.ts`
  - `packages/product/src/i18n.ts`
  - `packages/product/src/tours.ts`
  - `packages/product/src/service.ts`
  - `packages/product/src/index.ts`
  - `packages/product/test/*.test.ts`
  - `packages/server/src/routes/product.ts`

## Workstream 3C: AI Gateway & Dual-Mode MCP (`packages/ai/**`, `packages/server/src/routes/ai.ts`)

- **Owner:** Worker 3C
- **Files:**
  - `packages/ai/src/mcp-config.ts`
  - `packages/ai/src/prompts.ts`
  - `packages/ai/src/gateway.ts`
  - `packages/ai/src/mcp-dev.ts`
  - `packages/ai/src/mcp-stdio.ts`
  - `packages/ai/src/mcp-prod.ts`
  - `packages/ai/src/index.ts`
  - `packages/ai/test/*.test.ts`
  - `packages/server/src/routes/ai.ts`

## Shared Public Contracts

- Do NOT edit `packages/server/src/server.ts`, `packages/server/src/index.ts`, or `packages/core/*` — the Orchestrator wires all 3 route registrars, connects `onFlagRollback` -> `productService.rollbackFlag`, passes `resolveCohortBranch` to `CakebaseServer`, and adds `cakebase mcp stdio` to `cli.ts`.
- `ObservabilityService` / `ObservabilityStore`: `ingestOtlpLogs`, `ingestOtlpTraces`, `ingestBeacon`, `queryLogs`, `queryTraces`, `queryTimeSeries`, `saveDashboard`, `listDashboards`, `deleteDashboard`.
- `AlertEngine`: `createRule`, `listRules`, `deleteRule`, `evaluateLogEntry`, `evaluateScheduledRules`, `listEvents` (supports action types: `webhook`, `slack`, `rpc`, `rollback_flag`).
- `ProductService`: `init`, `setFlag`, `listFlags`, `deleteFlag`, `evaluateFlag`, `evaluateAllFlags`, `rollbackFlag(key, branch, tenantId)`, `resolveCohortBranch(req)`, `trackEvent`, `listEvents`, `setI18nBundle`, `getI18nBundle`, `recordMissingI18nKey`, `listMissingI18nKeys`, `listI18nNamespaces`, `upsertTour`, `listTours`, `getActiveTours`, `recordTourProgress`.
- `AiGateway`, `PromptStore`, `resolveMcpConfig`, `createDevMcpServer`, `startDevMcpStdio`, `createProdMcpServer`, `McpHitlManager`.
