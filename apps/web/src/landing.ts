import { CAKEY_HERO_SVG, CAKEY_ICON_SVG, CAKEY_MINI_SVG } from "./mascot.ts";

export function renderLandingHtml(): string {
	return `<!doctype html>
<html lang="en" data-theme="dark">
	<head>
		<meta charset="utf-8" />
		<meta name="viewport" content="width=device-width, initial-scale=1" />
		<title>Cakebase — The Bun-Native Backend That Feels Like a Piece of Cake</title>
		<meta
			name="description"
			content="Zero-dependency Bun 1.5 single-binary Backend-as-a-Service and composable TypeScript backend library. Auth, AST RLS, durable workflows, native WebSockets, and 3-file WAL SQLite."
		/>
		<link rel="icon" type="image/svg+xml" href="/favicon.svg" />
		<link rel="stylesheet" href="/styles.css" />
	</head>
	<body>
		<header class="navbar">
			<div class="nav-inner">
				<a class="nav-brand" href="/">
					${CAKEY_ICON_SVG}
					<span>Cakebase</span>
				</a>
				<nav class="nav-links" aria-label="Primary navigation">
					<a href="#tour">Tour</a>
					<a href="#benchmarks">Benchmarks</a>
					<a href="#playground">Playground</a>
					<a href="#examples">Examples</a>
					<a href="/docs">Docs</a>
					<a href="#waitlist">Cloud</a>
				</nav>
				<div class="nav-actions">
					<button type="button" class="theme-btn" id="theme-toggle" aria-label="Toggle dark and light theme">
						Light
					</button>
					<a class="btn btn-primary btn-sm" href="/docs/getting-started">Get Started</a>
				</div>
			</div>
		</header>

		<main>
			<section class="hero">
				<div class="container">
					<div class="hero-badge">Built natively on Bun 1.5 · Zero Docker required</div>
					<div class="mascot-stage">
						<button
							type="button"
							class="cakey-button"
							id="cakey-btn"
							aria-label="Tap Cakey for a sprinkle burst"
							title="Click me!"
						>
							${CAKEY_HERO_SVG}
						</button>
						<div class="cakey-toast" id="cakey-toast" role="status" aria-live="polite">
							Baked fresh with Bun 1.5!
						</div>
					</div>
					<h1 class="hero-title">
						The Bun-native backend that feels like a <span class="accent-text">piece of cake.</span>
					</h1>
					<p class="hero-sub">
						Auth, sandboxed AST RLS, durable workflows, native WebSockets, S3 storage, and
						branchable 3-file WAL SQLite — compiled into a single <strong>66 MB</strong> binary or
						imported directly via <code>createCakebase()</code>.
					</p>

					<div class="install-pill" aria-label="Quick install commands">
						<div class="install-tabs" role="tablist">
							<button type="button" class="install-tab active" role="tab" aria-selected="true" data-install="binary">
								Standalone Binary
							</button>
							<button type="button" class="install-tab" role="tab" aria-selected="false" data-install="library">
								Library Mode
							</button>
							<button type="button" class="install-tab" role="tab" aria-selected="false" data-install="daemon">
								Dev Daemon
							</button>
						</div>
						<div class="install-cmd-row">
							<code class="install-cmd" id="install-cmd">bun compile packages/cli/src/main.ts --outfile cakebase</code>
							<button type="button" class="copy-pill" id="install-copy">Copy</button>
						</div>
					</div>

					<div class="hero-ctas">
						<a class="btn btn-primary" href="/docs">Read the Docs →</a>
						<a class="btn btn-secondary" href="#playground">Try Live Playground ↓</a>
					</div>
				</div>

				<svg class="frosting-divider" viewBox="0 0 1440 72" preserveAspectRatio="none" aria-hidden="true">
					<path d="M0,22 C120,66 240,0 360,30 C480,60 600,10 720,34 C840,58 960,8 1080,32 C1200,56 1320,14 1440,38 L1440,72 L0,72 Z" />
				</svg>
			</section>

			<section class="section section-alt" id="benchmarks">
				<div class="container">
					<div class="section-head">
						<span class="section-kicker">Measured Footprint</span>
						<h2 class="section-title">Tiny binary. Ridiculous speed.</h2>
						<p class="section-desc">
							Real numbers measured straight from the Cakebase monorepo using Bun 1.5 native
							tooling — no heavy npm toolchains, no daemon soup.
						</p>
					</div>

					<div class="bench-grid">
						<div class="bench-card">
							<div class="bench-top">
								<span class="bench-metric pink">66 MB</span>
								<span class="bench-label">Single AOT binary</span>
							</div>
							<div class="bench-sub"><code>bun compile</code> · ~45 MB idle RAM on a $5 VPS</div>
							<div class="bench-track"><div class="bench-fill pink" data-bar="88"></div></div>
						</div>

						<div class="bench-card">
							<div class="bench-top">
								<span class="bench-metric gold">140 ms</span>
								<span class="bench-label">Monorepo typecheck</span>
							</div>
							<div class="bench-sub"><code>bun check -b</code> · 940 files / 21 projects</div>
							<div class="bench-track"><div class="bench-fill gold" data-bar="96"></div></div>
						</div>

						<div class="bench-card">
							<div class="bench-top">
								<span class="bench-metric mint">9 ms</span>
								<span class="bench-label">Monorepo lint</span>
							</div>
							<div class="bench-sub"><code>bun lint</code> · 170 files zero-config</div>
							<div class="bench-track"><div class="bench-fill mint" data-bar="99"></div></div>
						</div>

						<div class="bench-card">
							<div class="bench-top">
								<span class="bench-metric peach">0 Docker</span>
								<span class="bench-label">Local dev setup</span>
							</div>
							<div class="bench-sub">3-file WAL SQLite · APFS CoW instant branches</div>
							<div class="bench-track"><div class="bench-fill peach" data-bar="100"></div></div>
						</div>
					</div>
				</div>
			</section>

			<section class="section" id="tour">
				<div class="container">
					<div class="section-head">
						<span class="section-kicker">Interactive Tour</span>
						<h2 class="section-title">Everything you need, baked right in.</h2>
						<p class="section-desc">
							Click through the five pillars of Cakebase. No database hooks or hidden triggers —
							just explicit, typed TypeScript APIs.
						</p>
					</div>

					<div class="tour-shell">
						<div class="tour-tabs" role="tablist" aria-label="Cakebase feature tour">
							<button type="button" class="tour-tab active" role="tab" aria-selected="true" data-tour="dual">
								Dual-Mode Engine
							</button>
							<button type="button" class="tour-tab" role="tab" aria-selected="false" data-tour="auth">
								Auth &amp; AST RLS
							</button>
							<button type="button" class="tour-tab" role="tab" aria-selected="false" data-tour="workflows">
								Durable Workflows
							</button>
							<button type="button" class="tour-tab" role="tab" aria-selected="false" data-tour="realtime">
								Realtime WebSockets
							</button>
							<button type="button" class="tour-tab" role="tab" aria-selected="false" data-tour="deploy">
								Local → $5 VPS
							</button>
						</div>
						<div class="tour-body">
							<div class="tour-info">
								<div>
									<h3 id="tour-title">One core, two effortless modes</h3>
									<p id="tour-desc">
										Embed Cakebase directly inside your Bun HTTP server with createCakebase(), or
										compile the whole stack into a standalone binary that runs anywhere.
									</p>
								</div>
								<a class="btn btn-secondary btn-sm" id="tour-doc-link" href="/docs/getting-started">
									Explore guide →
								</a>
							</div>
							<div class="tour-code-wrap">
								<button type="button" class="copy-pill tour-copy" id="tour-copy">Copy</button>
								<pre><code id="tour-code"></code></pre>
							</div>
						</div>
					</div>
				</div>
			</section>

			<section class="section section-alt" id="playground">
				<div class="container">
					<div class="section-head">
						<span class="section-kicker">Baked Live on This Server</span>
						<h2 class="section-title">Dogfooded right on Cakebase.</h2>
						<p class="section-desc">
							This entire site — waitlist signups, multiplayer frosting notes, docs feedback, and
							instant Q&amp;A — runs live on Cakebase collections, RPCs, workflows, and WebSockets.
						</p>
					</div>

					<div class="live-stats" aria-label="Live server stats">
						<div class="stat-pill">
							<span class="stat-val" id="stat-visitors">1</span>
							<span class="stat-label">Live visitors (WS)</span>
						</div>
						<div class="stat-pill">
							<span class="stat-val" id="stat-docs">12</span>
							<span class="stat-label">Docs pages</span>
						</div>
						<div class="stat-pill">
							<span class="stat-val" id="stat-notes">0</span>
							<span class="stat-label">Notes baked</span>
						</div>
						<div class="stat-pill">
							<span class="stat-val" id="stat-waitlist">0</span>
							<span class="stat-label">Cloud waitlist</span>
						</div>
					</div>

					<div class="playground-grid">
						<div class="play-card">
							<div class="play-card-head">
								<h3>Live Frosting Note Board</h3>
								<div style="display:flex;align-items:center;gap:10px;">
									<span class="ws-status"><span class="ws-dot"></span><span id="ws-status-text">Connecting…</span></span>
									<button type="button" class="btn btn-secondary btn-sm" id="cheer-btn">Cheer Cakey!</button>
								</div>
							</div>

							<form class="note-form" id="note-form">
								<div class="note-row">
									<input
										type="text"
										id="note-author"
										class="input"
										maxlength="32"
										placeholder="Your name (optional)"
										style="max-width:170px;"
									/>
									<input
										type="text"
										id="note-message"
										class="input"
										maxlength="160"
										placeholder="Bake a cheerful note for everyone online…"
										required
									/>
									<button type="submit" class="btn btn-primary btn-sm">Bake Note!</button>
								</div>
								<div class="swatch-row" role="radiogroup" aria-label="Frosting color">
									<span class="swatch-label">Frosting:</span>
									<button type="button" class="swatch active" data-color="strawberry" aria-label="Strawberry pink"></button>
									<button type="button" class="swatch" data-color="buttercream" aria-label="Buttercream gold"></button>
									<button type="button" class="swatch" data-color="mint" aria-label="Mint"></button>
									<button type="button" class="swatch" data-color="peach" aria-label="Peach"></button>
									<button type="button" class="swatch" data-color="blueberry" aria-label="Blueberry"></button>
								</div>
							</form>

							<div class="notes-board" id="notes-board" aria-live="polite">
								<div class="note-empty">No notes baked yet. Be the first!</div>
							</div>
						</div>

						<div class="play-card">
							<div class="play-card-head">
								<h3>Ask Cakey (Docs Q&amp;A)</h3>
							</div>
							<form id="ask-form" style="display:flex;gap:8px;">
								<input
									type="search"
									id="ask-input"
									class="input"
									placeholder="Ask about $5 VPS, WebSockets, RLS…"
									required
								/>
								<button type="submit" class="btn btn-primary btn-sm">Ask</button>
							</form>
							<div class="ask-results" id="ask-results" aria-live="polite"></div>
						</div>
					</div>
				</div>
			</section>

			<section class="section" id="examples">
				<div class="container">
					<div class="section-head">
						<span class="section-kicker">Starter Examples</span>
						<h2 class="section-title">Eight real-world blueprints.</h2>
						<p class="section-desc">
							Clone, tweak, and deploy web, realtime, desktop, and VPS apps built cleanly on Cakebase primitives.
						</p>
					</div>

					<div class="examples-grid">
						<a class="example-card" href="/docs/examples-showcase">
							<span class="example-emoji">📊</span>
							<h3>Beszel Monitor</h3>
							<p>Lightweight server &amp; metrics monitor storing time-series snapshots in 3-file WAL SQLite.</p>
							<span class="example-link-label">View guide →</span>
						</a>
						<a class="example-card" href="/docs/from-pocketbase">
							<span class="example-emoji">📝</span>
							<h3>Realtime Blog CMS</h3>
							<p>Drop-in PocketBase-style collections, live SSE feeds, Markdown rendering, and admin UI.</p>
							<span class="example-link-label">From PocketBase →</span>
						</a>
						<a class="example-card" href="/docs/from-supabase">
							<span class="example-emoji">💬</span>
							<h3>Slack Clone</h3>
							<p>Channels, threads, presence, and sandboxed AST RLS rules scoped cleanly by tenant &amp; branch.</p>
							<span class="example-link-label">From Supabase →</span>
						</a>
						<a class="example-card" href="/docs/examples-showcase">
							<span class="example-emoji">🚀</span>
							<h3>SaaS Starter</h3>
							<p>Argon2id auth, branch-scoped JWTs, durable onboarding workflows, and encrypted secrets.</p>
							<span class="example-link-label">View guide →</span>
						</a>
						<a class="example-card" href="/docs/realtime-and-games">
							<span class="example-emoji">🔮</span>
							<h3>Neon Orb Arena</h3>
							<p>Multiplayer game server powered by native Bun.serve WebSockets and branchTopic rooms.</p>
							<span class="example-link-label">Realtime guide →</span>
						</a>
						<a class="example-card" href="/docs/deploy-5-dollar-vps">
							<span class="example-emoji">🖥️</span>
							<h3>$5 VPS Deploy Kit</h3>
							<p>Single binary, systemd unit, and Caddyfile with auto-HTTPS and SSE flush_interval -1.</p>
							<span class="example-link-label">Deploy guide →</span>
						</a>
						<a class="example-card" href="/docs/examples-showcase#7-electron-sidecar-desktop-app-examples-electron-sidecar-app">
							<span class="example-emoji">⚡</span>
							<h3>Electron Sidecar</h3>
							<p>Offline-first Notes app using a compiled AOT sidecar, safeStorage, and zero electron-rebuild.</p>
							<span class="example-link-label">View guide →</span>
						</a>
						<a class="example-card" href="/docs/examples-showcase#8-in-process-bun-desktop-app-examples-bun-desktop-app">
							<span class="example-emoji">🪟</span>
							<h3>Bun Desktop App</h3>
							<p>In-process Library Mode with Electrobun native windows and Bun.WebView headless E2E tests.</p>
							<span class="example-link-label">View guide →</span>
						</a>
					</div>
				</div>
			</section>

			<section class="section section-alt" id="waitlist">
				<div class="container">
					<div class="waitlist-card">
						<span class="section-kicker">Cakebase Cloud</span>
						<h2 class="section-title">Instant branch previews, zero ops.</h2>
						<p class="section-desc">
							Self-host free forever on your $5 VPS — or join the waitlist for managed Cakebase
							Cloud with automatic APFS/CoW preview branches and global edge caching.
						</p>
						<form class="waitlist-form" id="waitlist-form">
							<input
								type="email"
								id="waitlist-email"
								class="input"
								placeholder="you@awesome.dev"
								required
							/>
							<button type="submit" class="btn btn-primary">Join Waitlist</button>
						</form>
						<div class="waitlist-status" id="waitlist-status" role="status" aria-live="polite"></div>
					</div>
				</div>
			</section>
		</main>

		<footer class="footer">
			<div class="container footer-inner">
				<div class="footer-brand">
					${CAKEY_MINI_SVG}
					<span>Cakebase</span>
				</div>
				<div class="footer-links">
					<a href="/docs">Docs</a>
					<a href="/docs/examples-showcase">Examples</a>
					<a href="/docs/deploy-5-dollar-vps">$5 VPS</a>
					<a href="/docs/gotchas">Gotchas</a>
					<a href="/docs/reference">API Reference</a>
					<a href="/_admin">Admin</a>
				</div>
				<div class="powered-badge">Powered by Cakebase · Single 66 MB Bun 1.5 AOT binary</div>
			</div>
		</footer>

		<div class="confetti-layer" id="confetti-layer" aria-hidden="true"></div>
		<script type="module" src="/site.js"></script>
	</body>
</html>`;
}
