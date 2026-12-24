---
title: Introduction
section: Start Here
slug: introduction
summary: Cakebase is a Bun-native Backend-as-a-Service in one 66 MB binary or embeddable library with a visual /_admin collection builder and CoW branching.
order: 1
---

Cakebase is a Bun 1.5-native Backend-as-a-Service that replaces PocketBase, Supabase, and Docker Compose with a single runtime. Run it as a **66 MB compiled binary** or embed it as a **TypeScript library** inside your own server.

## What You Get

- **PocketBase-style `/_admin` collection builder** — create tables, fields, and rules visually in the browser, or declare them in `collections/*.toml`.
- **3-file WAL SQLite + CoW branching** — `app.db`, `queue.db`, and `logs.db` never block app writes. Instant copy-on-write branches for local dev and previews; swap to Postgres or MySQL with one env var.
- **Auth, AST RLS & encrypted secrets** — Argon2id passwords, TOTP MFA, refresh rotation, and AES-GCM per-project DEKs.
- **Storage, realtime & workflows** — quarantine-first ClamAV scanning, `Bun.Image` resizing, native `Bun.serve` SSE/WebSockets, OpenFeature flags, OTLP logs, durable workflows, and dual-mode MCP.

## Two Deployment Modes

| Mode               | How It Runs                                               | Best For                                                            |
| ------------------ | --------------------------------------------------------- | ------------------------------------------------------------------- |
| **Appliance Mode** | `cakebase dev` or `cakebase serve` + `/_admin` / `*.toml` | Standalone backend, $5 VPS, Electron sidecar, zero-boilerplate CRUD |
| **Library Mode**   | `await createCakebase({ ... })` inside your Bun server    | Custom HTTP/WS routes, typed `defineRpc`, in-process desktop apps   |

Both modes share the same storage, security, and branching model.

## Where to Go Next

- **[Quickstart](/docs/quickstart)** — Start Cakebase, create a collection in `/_admin`, and connect a Next.js app in 4 steps.
- **[Examples Showcase](/docs/examples-showcase)** — Run 8 complete, tested apps (Slack clone, Beszel monitor, arena game, desktop apps).
- **[$5/month VPS Runbook](/docs/deploy-5-dollar-vps)** — Deploy the 66 MB binary in production with Caddy, `systemd`, and S3/R2 backups.
