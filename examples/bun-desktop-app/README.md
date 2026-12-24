# Cakebase QuickDesk — Bun-Native Desktop App (In-Process Library Mode)

This example runs **Cakebase 100% in-process** inside a Bun-native desktop app — no child process sidecar, no Chromium, and no Node.js runtime.

## `Bun.WebView` vs Electrobun

These two tools serve different roles and pair nicely together:

- **Electrobun (`electrobun/bun` `BrowserWindow`)** opens a real **native OS desktop window** using the system WebView, running Cakebase inside the same Bun main process (`src/electrobun-main.ts`).
- **`Bun.WebView`** is **Bun 1.5's built-in headless browser** (zero Playwright/Puppeteer needed). In `test/bun-desktop.test.ts`, it drives the real rendered DOM, clicks buttons, reloads the page, and asserts persistence across reloads inside `bun test`.

## Desktop Packaging Comparison

| Approach                  | Cakebase Execution                                 | Runtime & Window                          | Typical Overhead                | Sidecar Required                               |
| ------------------------- | -------------------------------------------------- | ----------------------------------------- | ------------------------------- | ---------------------------------------------- |
| **Electron Sidecar**      | Child process binary (`cakebase`)                  | Node.js + bundled Chromium                | Large (~120 MB+ bundle)         | Yes (`child_process.spawn`)                    |
| **Electrobun In-Process** | Direct `createCakebase()` in main process          | Bun + native OS WebView (`BrowserWindow`) | Small (no Chromium, no Node.js) | **No**                                         |
| **Tauri Sidecar**         | Child process binary (`binaries/cakebase-sidecar`) | Rust shell + native OS WebView            | Small                           | Yes (`externalBin` in `tauri/tauri.conf.json`) |

## What's Inside

- `src/app.ts` — `createBunDesktopApp()` booting Cakebase in Library Mode with:
  - Collections: `tasks` (`title`, `done`, `tag`) and `snippets` (`title`, `language`, `code`)
  - RPCs (`defineRpc`): `desktop.quickCapture` and `desktop.searchAll` (in-process, zero network hops)
  - Pre-seeded OpenFeature flag: `compact_mode: false` on `main`
  - Self-contained HTML/CSS/JS UI at `GET /` with live SSE sync on `/v1/realtime/collections/tasks`
- `src/electrobun-main.ts` — Electrobun entrypoint opening a native `BrowserWindow` pointing at `addr.url` and calling `app.stop()` on close
- `src/electrobun-ambient.d.ts` — Minimal ambient types for `electrobun/bun` so typechecking works without downloading Electrobun binaries
- `src/desktop.ts` — Instant local preview launcher (`PORT`, default `8096`)
- `electrobun.config.ts` — Ready-to-use Electrobun config targeting `src/electrobun-main.ts`
- `tauri/tauri.conf.json` — Tauri v2 `externalBin` reference config for side-by-side comparison
- `test/bun-desktop.test.ts` — Real `Bun.WebView` headless browser E2E test verifying UI render, task creation, reload persistence in 3-file WAL SQLite, and `desktop.searchAll` RPC

## Run & Test

```bash
# Instant local preview (default http://127.0.0.1:8096)
bun run start

# Run the real Bun.WebView headless browser E2E test
bun test examples/bun-desktop-app

# Typecheck
bun check -p examples/bun-desktop-app
```

To package as a native desktop app with Electrobun, install `electrobun` in this directory and build using `electrobun.config.ts`.
