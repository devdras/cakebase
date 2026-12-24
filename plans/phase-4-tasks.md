# Phase 4 Tasks — Exact File Ownership & Shared Contracts

## Workstream 4A: Embedded Admin UI (`apps/admin-ui/**`, `scripts/embed-admin-ui.ts`, `packages/server/src/admin-assets.ts`)

- **Owner:** Worker 4A
- **Files:**
  - `apps/admin-ui/index.html` (MUST contain `<title>Cakebase Admin</title>`)
  - `apps/admin-ui/vite.config.ts` (`base: "/_admin/"`)
  - `apps/admin-ui/src/**` (SolidJS + `uPlot` 5 panel types + 11 complete views + global Branch Switcher + leak-proof branch banner + Tenant selector)
  - `scripts/embed-admin-ui.ts` (walks `apps/admin-ui/dist/**` -> generates `packages/server/src/admin-assets.ts`)
  - `packages/server/src/admin-assets.ts` (generated output preserving `AdminAssetEntry`, `ADMIN_ASSETS`, `serveAdminAsset`)

## Workstream 4B: Isomorphic `@cakebase/sdk`, Worktree Daemon & Cloud CLI (`packages/sdk/**`, `packages/core/src/daemon.ts`, `packages/core/src/cli-cloud.ts`)

- **Owner:** Worker 4B
- **Files:**
  - `packages/sdk/src/server.ts` (`@cakebase/sdk/server`)
  - `packages/sdk/src/proxy.ts` (`@cakebase/sdk/proxy` — Next.js 16 `proxy.ts`, TanStack Start, SvelteKit, Nuxt, SolidStart)
  - `packages/sdk/src/client.ts` (`@cakebase/sdk/client` — TanStack Query `queryOptions`/`mutationOptions`, jittered WS/SSE reconnect, `sendBeacon`, DOM `TourOverlayController`)
  - `packages/sdk/src/index.ts`
  - `packages/sdk/test/*.test.ts`
  - `packages/core/src/daemon.ts` (`detectGitWorktree`, `sanitizeBranchLabel`, `runWorktreeDevDaemon`)
  - `packages/core/src/cli-cloud.ts` (`runLinkCommand`, `runPullCommand`, `runPromoteCommand`)
  - `packages/core/test/daemon-cloud.test.ts`

## Workstream 4C: Managed Cloud Control Plane & Helm Chart (`packages/control-plane/**`, `deploy/helm/cakebase/**`)

- **Owner:** Worker 4C
- **Files:**
  - `packages/control-plane/src/framework-detector.ts` (Nitro, Next.js standalone, SvelteKit, Vite SPA)
  - `packages/control-plane/src/builder.ts` (`MicroVmDriver`, `CdnOffloader`, `EphemeralBuildOrchestrator`, `allowedScopes: ["build_public"]`, atomic blue-green swap + `/readyz` rollback)
  - `packages/control-plane/src/orchestrators/fly-machines.ts` (`sit`/`uat`/`preprod`/`prod`)
  - `packages/control-plane/src/orchestrators/fly-sprites.ts` (ephemeral PR previews + idle hibernation)
  - `packages/control-plane/src/orchestrators/k8s-byoc.ts` (K8s Deployment/Service/HPA/NetworkPolicy/Ingress YAML)
  - `packages/control-plane/src/control-plane.ts` (dogfooded on `createCakebase()` with physically isolated storage)
  - `packages/control-plane/src/index.ts`
  - `packages/control-plane/test/*.test.ts`
  - `deploy/helm/cakebase/Chart.yaml`
  - `deploy/helm/cakebase/values.yaml`
  - `deploy/helm/cakebase/templates/api.yaml`
  - `deploy/helm/cakebase/templates/worker.yaml`
  - `deploy/helm/cakebase/templates/admin.yaml`
  - `deploy/helm/cakebase/templates/clamd.yaml`
  - `deploy/helm/cakebase/templates/ingress.yaml`

## Integration Contract

- Do NOT edit `packages/server/src/server.ts`, `packages/server/src/index.ts`, `packages/core/src/cli.ts`, or `packages/core/src/create-cakebase.ts` — Orchestrator wires `/_daemon/{register,unregister,status}` and CLI commands `dev`, `link`, `pull`, `promote` after all 3 workers complete.
