---
title: Introduction
section: Getting Started
slug: introduction
summary: What Cakebase is, dual-mode architecture (appliance vs library), feature matrix, and the zero-external-tooling Bun 1.5 native stack.
order: 1
---

**Cakebase** is a Bun-native, single-binary Backend-as-a-Service (BaaS) and composable backend library (`createCakebase()`). It boots locally with zero external dependencies, scales horizontally across Postgres, MySQL, Redis/Valkey, and S3/R2, and compiles into a standalone **66 MB AOT executable** via `bun compile` with an embedded Admin UI.

Instead of stitching together a separate auth server, database proxy, queue worker, object optimizer, feature flag SaaS, and log aggregator, Cakebase ships them as one cohesive engine built natively on **Bun 1.5**.

## Dual-Mode Architecture

Cakebase supports two deployment modes powered by the exact same core runtime:

| Mode               | Entrypoint                               | Best For                                                                    | Custom Logic                                                                             |
| ------------------ | ---------------------------------------- | --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| **Appliance Mode** | `cakebase dev` / `cakebase serve`        | Drop-in BaaS behind Next.js, TanStack Start, SvelteKit, Nuxt, or SolidStart | Declarative `cakebase.toml` + `collections/*.toml` + dynamically loaded `functions/*.ts` |
| **Library Mode**   | `createCakebase()` from `@cakebase/core` | Custom standalone binaries, embedded backends, games, monitoring hubs       | Statically bundled `defineRpc` and `defineWorkflow` compiled into a single binary        |

Both modes share the same 3-file WAL SQLite layout locally, the same HTTP/SSE/WebSocket router, the same Admin UI at `/_admin`, and the same horizontal scaling roles (`--role=all|api|worker|admin`).

## Feature Matrix

| Capability               | Included in Cakebase                                                                     | Local Default                                       | Horizontal / Production               |
| ------------------------ | ---------------------------------------------------------------------------------------- | --------------------------------------------------- | ------------------------------------- |
| **Database**             | Unified `Bun.SQL` adapter + 2-track migrations                                           | 3-file WAL SQLite (`app.db`, `queue.db`, `logs.db`) | Postgres / MySQL / Neon               |
| **Branching**            | First-class `tenantId` & `branch` context                                                | CoW file clone (`COPYFILE_FICLONE` / `VACUUM INTO`) | Postgres template / Neon API          |
| **Auth & RLS**           | Argon2id, branch-scoped JWT, rotating refresh, OAuth2/PKCE, WebAuthn, TOTP, S2S API keys | Built-in (`auth` tables in `app.db`)                | Same, stateless across API replicas   |
| **Storage**              | S3/local adapter, magic-byte validation, ClamAV quarantine, `Bun.Image` WebP pipeline    | Local FS (`branches/<name>/`)                       | `Bun.s3` (S3 / Cloudflare R2 / MinIO) |
| **Queues & Workflows**   | Retries, DLQ, distributed cron leases, Inngest-style durable `defineWorkflow`            | `queue.db` SQLite                                   | Postgres `SKIP LOCKED` or `Bun.redis` |
| **Realtime**             | SSE collection streams + native `Bun.serve` WebSockets (`branchTopic`)                   | In-process pub/sub                                  | Redis/Valkey fan-out                  |
| **Feature Flags & i18n** | OpenFeature OFREP, SSE invalidation, i18n bundles with ETag, onboarding tours            | Built-in                                            | Same                                  |
| **Observability**        | OTLP logs/traces, `sendBeacon` telemetry, PII scrubbing, live tail, alert auto-rollback  | `logs.db` SQLite                                    | Same + optional cold Parquet addon    |
| **AI & MCP**             | AI Gateway (token metering, hard budget caps, versioned prompts) + Dual-Mode MCP         | Off by default (`MCP_DEV_ENABLED=false`)            | Prod MCP (`/_mcp/v1`) with HITL       |
| **Secrets Vault**        | Envelope encryption (KEK -> per-project DEK via AES-256-GCM)                             | `.master.key` in dev                                | `CAKEBASE_MASTER_KEY` env var         |

## Bun 1.5 Native Stack

Cakebase avoids heavy npm dependencies and external build tooling by leaning directly on Bun 1.5 built-ins:

- **`Bun.serve`** — HTTP router, SSE streaming, and native WebSockets with topic pub/sub.
- **`Bun.SQL` & `bun:sqlite`** — Unified SQL adapter for Postgres/MySQL and zero-dependency local WAL SQLite.
- **`Bun.s3` / `Bun.S3Client`** — Native S3, Cloudflare R2, and MinIO object storage without `@aws-sdk/client-s3`.
- **`Bun.redis` / `Bun.RedisClient`** — Native Redis/Valkey client without `ioredis`.
- **`Bun.password`** — Built-in Argon2id password hashing and verification.
- **`Bun.Image`** — Native image inspection and WebP/JPEG/PNG resizing without `sharp`.
- **`Bun.markdown.html()`** — Native CommonMark/GFM Markdown renderer powering this docs site with zero dependencies.
- **`Bun.TOML` & `Bun.YAML`** — Native configuration parsing for `cakebase.toml` and declarative schemas.
- **`bun check -b` / `bun lint` / `bun fmt` / `bun compile`** — Built-in TypeScript checking, linting, formatting, and AOT compilation into a **66 MB standalone binary**.

## Explicit Control Flow (No Hidden Triggers)

Cakebase intentionally has **no database triggers and no hidden lifecycle hooks**. Every mutation side effect, background job, cron schedule, webhook handler, and Prod MCP tool is declared explicitly via `defineRpc` or `defineWorkflow`. This makes branch replay, durable recovery, and AI agent debugging predictable.

## Where to Go Next

- Jump into the [60-Second Quickstart](/docs/quickstart) to boot your first server.
- Learn how 3-file SQLite and CoW branching work in [Core Concepts](/docs/core-concepts).
- Browse all 6 working apps in [Examples Showcase](/docs/examples-showcase).
- Ready to ship? Read [Local to Hosted](/docs/local-to-hosted) or the [$5/month VPS Runbook](/docs/deploy-5-dollar-vps).
