# Cakebase Electron Sidecar App

Run **Cakebase Library Mode** inside an **Electron** desktop app as a compiled **Bun 1.5 AOT sidecar binary** — with zero native-addon rebuild pain, strict `proxy_only` IPC security, and seamless Local ↔ Hosted Cloud switching.

## Architecture

```
┌──────────────────────────────────────────────────────────┐
│ Electron Renderer (renderer.html, contextIsolation=true) │
│   └─ window.cakebaseDesktop.request / switchTarget       │
└───────────────────────────┬──────────────────────────────┘
                            │ IPC (preload.ts)
┌───────────────────────────▼──────────────────────────────┐
│ Electron Main Process (Node.js)                          │
│   ├─ safeStorage → encrypts/decrypts CAKEBASE_MASTER_KEY │
│   ├─ CakebaseSidecarManager (node:child_process + crypto)│
│   │    ├─ generates random 32-byte CAKEBASE_PROXY_SECRET │
│   │    ├─ injects x-cakebase-proxy-secret header         │
│   │    └─ switches Local Sidecar ↔ Remote Hosted URL     │
└───────────────────────────┬──────────────────────────────┘
                            │ HTTP on 127.0.0.1:<ephemeral>
┌───────────────────────────▼──────────────────────────────┐
│ Cakebase Sidecar (Bun 1.5 AOT binary: cakebase-sidecar)  │
│   ├─ ACCESS_MODE=proxy_only (direct requests → 403)      │
│   ├─ WAL SQLite (notes, sync_log) in app userData        │
│   ├─ RPCs: desktop.togglePin, exportMarkdown, triggerSync│
│   ├─ Durable Workflow: cloudSyncWorkflow                 │
│   └─ Native WebSocket: /ws/notes (branchTopic)           │
└──────────────────────────────────────────────────────────┘
```

## Why Sidecar Beats `electron-rebuild`

Traditional Electron apps embed `better-sqlite3`, `sharp`, and `argon2` directly in Node, forcing fragile C++ ABI rebuilds on every Electron/OS upgrade. Compiling Cakebase with `bun compile` produces a self-contained binary that ships with `bun:sqlite`, `Bun.Image`, and `Bun.password` built in — Electron simply spawns it from `extraResources`.

## Security Boundary

1. **`ACCESS_MODE=proxy_only`**: The sidecar refuses direct requests from other local processes or browser tabs with **`403 Forbidden`**. Only `/healthz` is exempt.
2. **Per-launch random secret**: `CakebaseSidecarManager` generates a fresh 32-byte hex `CAKEBASE_PROXY_SECRET` on every launch and injects `x-cakebase-proxy-secret` from the Electron Main process.
3. **OS Keychain via `safeStorage`**: `CAKEBASE_MASTER_KEY` is encrypted with Electron `safeStorage` before being written to `userData`.
4. **Hardened Renderer**: `BrowserWindow` runs with `contextIsolation: true`, `nodeIntegration: false`, and `sandbox: true`.

## Cross-Compile the Sidecar

```bash
# Host platform
bun compile src/backend-entry.ts --outfile dist/cakebase-sidecar

# macOS Apple Silicon / Intel
bun compile --target=bun-darwin-arm64 src/backend-entry.ts --outfile dist/cakebase-sidecar
bun compile --target=bun-darwin-x64 src/backend-entry.ts --outfile dist/cakebase-sidecar

# Linux x64 / Windows x64
bun compile --target=bun-linux-x64 src/backend-entry.ts --outfile dist/cakebase-sidecar
bun compile --target=bun-windows-x64 src/backend-entry.ts --outfile dist/cakebase-sidecar.exe
```

## Run & Test

```bash
# Run backend standalone (dev)
bun run dev:backend

# Run spawned-process E2E tests
bun test

# Typecheck
bun check -p tsconfig.json
```

To launch with Electron:

```bash
npm install -D electron electron-builder
npx electron electron/main.ts
# or package with:
npx electron-builder --config electron-builder.yml
```
