---
title: Introduction
section: Start Here
slug: introduction
summary: Cakebase is a Bun-native Backend-as-a-Service replacing PocketBase, Supabase, and Docker Compose with one 66 MB binary or embeddable library.
order: 1
---

Cakebase is a Bun 1.5-native Backend-as-a-Service that replaces PocketBase, Supabase, and multi-container Docker Compose stacks with a single runtime. It runs either as a **66 MB compiled binary** or as an **embeddable TypeScript library** inside your own server.

## What You Get

- **3-file WAL SQLite** (`app.db`, `queue.db`, `logs.db`) so background jobs and logs never block app writes — swap to Postgres or MySQL by changing one env var.
- **Auth, AST RLS & encrypted secrets** with Argon2id passwords, TOTP MFA, refresh rotation, and AES-GCM per-project DEKs.
- **Storage with quarantine-first ClamAV scanning** and native `Bun.Image` WebP/JPEG/PNG resizing on signed URLs.
- **Explicit RPCs & durable workflows** with memoized `step.run`, `step.sleep`, and `step.waitForEvent` — zero hidden DB hooks or triggers.
- **Built-in realtime, flags & observability** via native `Bun.serve` SSE/WebSockets, OpenFeature (OFREP) flags, i18n, OTLP logs, and dual-mode MCP.

## Two Deployment Modes

| Mode               | How It Runs                                               | Best For                                                            |
| ------------------ | --------------------------------------------------------- | ------------------------------------------------------------------- |
| **Appliance Mode** | `cakebase serve` or `cakebase dev` + `collections/*.toml` | Standalone backend, $5 VPS, Electron sidecar, zero-boilerplate CRUD |
| **Library Mode**   | `await createCakebase({ ... })` inside your Bun server    | Custom HTTP/WS routes, typed `defineRpc`, in-process desktop apps   |

Both modes share the same storage, security, and branching model.

## Where to Go Next

- **[Quickstart](/docs/quickstart)** — Go from zero to a connected Next.js app in under 5 minutes.
- **[Examples Showcase](/docs/examples-showcase)** — Run 8 complete, tested apps (Slack clone, Beszel monitor, arena game, desktop apps).
- **[$5/month VPS Runbook](/docs/deploy-5-dollar-vps)** — Deploy the 66 MB binary in production with Caddy, `systemd`, and S3/R2 backups.
