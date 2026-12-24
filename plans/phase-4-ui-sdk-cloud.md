# Phase 4: Embedded Admin UI, Isomorphic SDK, Worktree CLI & Cloud

## Goal

Embedded Admin SPA with `uPlot` dashboards, universal framework SDK + worktree daemon, and Managed Cloud Control Plane.

## Parallel Workstreams

1. **Embedded Admin UI (`apps/admin-ui`):**
   - Svelte 5 or SolidJS SPA bundled directly into the `bun build --compile` binary at `/_admin`.
   - Views: Branch switcher, Collections, Auth/Orgs, Queues/Workflows/DLQ, Storage, Secrets Vault, SSE Log Viewer, Flags, Tours, i18n, and custom `uPlot` Dashboards (5 core panel types).
2. **Isomorphic SDK & Worktree CLI (`packages/sdk`, `packages/core`):**
   - `@cakebase/sdk/server`, `/proxy` (Next.js 16 `proxy.ts`, TanStack Start, SvelteKit, Nuxt, SolidStart), and `/client` (TanStack Query `queryOptions`/`mutationOptions`, jittered WS/SSE reconnect, `sendBeacon`, tour overlay).
   - Shared local `cakebase dev` daemon with automatic Git worktree branch detection (`<branch>.localhost:8080`).
   - `cakebase link --env <env>`, `cakebase pull`, `cakebase promote`, `cakebase export` / `cakebase import`.
3. **Managed Cloud Control Plane & App Builds (`packages/control-plane`):**
   - Dogfooded on Cakebase (physically isolated from customer data plane).
   - Universal framework detector/builder (Nitro, Next.js standalone, SvelteKit, Vite SPA) running inside **single-use ephemeral microVMs** with static CDN offloading and atomic blue-green swaps.
   - Orchestrator adapters: Fly Machines (`sit`/`uat`/`preprod`/`prod`), Fly Sprites (ephemeral PR previews + idle hibernation), and Kubernetes/BYOC (`docker-compose.yml` + Helm).

## Exit Criteria

- Two Git worktrees run `cakebase dev` simultaneously against one daemon with isolated DBs and zero port conflicts.
- Single compiled binary serves the embedded Admin UI with live SSE logs and a `uPlot` dashboard.
