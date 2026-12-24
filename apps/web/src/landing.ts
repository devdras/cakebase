import { CAKEY_HERO_SVG, CAKEY_ICON_SVG, CAKEY_MINI_SVG } from "./mascot.ts";

export function renderLandingHtml(): string {
	return `<!doctype html>
<html lang="en" data-theme="dark">
	<head>
		<meta charset="utf-8" />
		<meta name="viewport" content="width=device-width, initial-scale=1" />
		<title>Cakebase — Your entire backend in one Bun binary</title>
		<meta
			name="description"
			content="Database, auth, storage, realtime, and workflows — zero Docker locally, scales to Postgres & S3, runs on a $5 VPS."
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
					<a href="#benefits">Benefits</a>
					<a href="#quickstart">Quickstart</a>
					<a href="#examples">Examples</a>
					<a href="/docs">Docs</a>
				</nav>
				<div class="nav-actions">
					<button type="button" class="theme-btn" id="theme-toggle" aria-label="Toggle dark and light theme">
						Light
					</button>
					<a class="btn btn-primary btn-sm" href="/docs/quickstart">Get Started</a>
				</div>
			</div>
		</header>

		<main>
			<section class="hero">
				<div class="container">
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
						Your entire backend <span class="accent-text">in one Bun binary.</span>
					</h1>
					<p class="hero-sub">
						Database, auth, storage, realtime, and workflows — zero Docker locally, scales to Postgres
						&amp; S3, runs on a $5 VPS.
					</p>

					<div class="install-bar" aria-label="Quick install command">
						<div class="install-tabs" role="tablist">
							<button type="button" class="install-tab active" role="tab" aria-selected="true" data-install="cli">
								CLI
							</button>
							<button type="button" class="install-tab" role="tab" aria-selected="false" data-install="library">
								Library
							</button>
						</div>
						<div class="install-cmd-row">
							<code class="install-cmd" id="install-cmd">cakebase dev</code>
							<button type="button" class="copy-pill" id="install-copy">Copy</button>
						</div>
					</div>

					<div class="hero-ctas">
						<a class="btn btn-primary" href="/docs/quickstart">Start in 2 minutes →</a>
						<a class="btn btn-secondary" href="/docs">Read the Docs</a>
					</div>
				</div>

				<svg class="frosting-divider" viewBox="0 0 1440 48" preserveAspectRatio="none" aria-hidden="true">
					<path d="M0,18 C180,44 360,2 540,22 C720,42 900,6 1080,24 C1260,42 1380,12 1440,24 L1440,48 L0,48 Z" />
				</svg>
			</section>

			<section class="section section-alt" id="benefits">
				<div class="container">
					<div class="benefits-grid">
						<div class="benefit-card">
							<span class="benefit-icon" aria-hidden="true">🗄️</span>
							<h3>Database &amp; Branching</h3>
							<p>3-file SQLite locally with instant copy-on-write branches. Swap to Postgres with one env var.</p>
						</div>
						<div class="benefit-card">
							<span class="benefit-icon" aria-hidden="true">🔐</span>
							<h3>Auth &amp; RLS</h3>
							<p>Passwords, OAuth, passkeys, TOTP, orgs, and safe expression row-level security built in.</p>
						</div>
						<div class="benefit-card">
							<span class="benefit-icon" aria-hidden="true">🖼️</span>
							<h3>Storage &amp; Images</h3>
							<p>Local disk or S3 uploads with malware quarantine and on-the-fly <code>Bun.Image</code> WebP resizing.</p>
						</div>
						<div class="benefit-card">
							<span class="benefit-icon" aria-hidden="true">⚡</span>
							<h3>Realtime &amp; Workflows</h3>
							<p>Native WebSockets, live SSE streams, queues, and durable <code>step.sleep</code> workflows.</p>
						</div>
						<div class="benefit-card">
							<span class="benefit-icon" aria-hidden="true">🧩</span>
							<h3>Binary or Library</h3>
							<p>Run <code>cakebase serve</code> standalone or import <code>createCakebase()</code> into TypeScript.</p>
						</div>
						<div class="benefit-card">
							<span class="benefit-icon" aria-hidden="true">🚀</span>
							<h3>Runs on a $5 VPS</h3>
							<p>Compiles to one 66 MB executable (~45 MB RAM). Self-host anywhere, zero lock-in.</p>
						</div>
					</div>
				</div>
			</section>

			<section class="section" id="quickstart">
				<div class="container">
					<div class="section-head">
						<h2 class="section-title">From zero to connected in 3 steps</h2>
					</div>

					<div class="code-preview">
						<div class="code-tabs" role="tablist" aria-label="Quickstart steps">
							<button type="button" class="code-tab active" role="tab" aria-selected="true" data-step="schema">
								1. Define schema
							</button>
							<button type="button" class="code-tab" role="tab" aria-selected="false" data-step="run">
								2. Run locally
							</button>
							<button type="button" class="code-tab" role="tab" aria-selected="false" data-step="connect">
								3. Connect Next.js
							</button>
						</div>
						<div class="code-panel">
							<button type="button" class="copy-pill code-copy" id="step-copy">Copy</button>
							<pre><code id="step-code"></code></pre>
						</div>
					</div>
				</div>
			</section>

			<section class="section section-alt" id="playground">
				<div class="container">
					<div class="section-head">
						<h2 class="section-title">Try it live — running on Cakebase</h2>
					</div>

					<div class="playground-grid">
						<div class="play-card">
							<div class="play-card-head">
								<div class="play-title-group">
									<h3>Live Note Board</h3>
									<span class="ws-status"><span class="ws-dot"></span><span id="ws-status-text">Connecting…</span></span>
								</div>
								<button type="button" class="btn btn-secondary btn-sm" id="cheer-btn">Cheer 🎉</button>
							</div>

							<form class="note-form" id="note-form">
								<div class="note-row">
									<input
										type="text"
										id="note-message"
										class="input"
										maxlength="160"
										placeholder="Post a note for everyone online…"
										required
									/>
									<button type="submit" class="btn btn-primary btn-sm">Post</button>
								</div>
								<div class="note-meta-row">
									<div class="swatch-row" role="radiogroup" aria-label="Frosting color">
										<button type="button" class="swatch active" data-color="strawberry" aria-label="Strawberry pink"></button>
										<button type="button" class="swatch" data-color="buttercream" aria-label="Buttercream gold"></button>
										<button type="button" class="swatch" data-color="mint" aria-label="Mint"></button>
										<button type="button" class="swatch" data-color="peach" aria-label="Peach"></button>
										<button type="button" class="swatch" data-color="blueberry" aria-label="Blueberry"></button>
									</div>
									<input
										type="text"
										id="note-author"
										class="input input-compact"
										maxlength="32"
										placeholder="Your name (optional)"
									/>
								</div>
							</form>

							<div class="notes-board" id="notes-board" aria-live="polite">
								<div class="note-empty">No notes yet. Say hello!</div>
							</div>
						</div>

						<div class="play-card">
							<div class="play-card-head">
								<h3>Ask the Docs</h3>
							</div>
							<form class="ask-form" id="ask-form">
								<input
									type="search"
									id="ask-input"
									class="input"
									placeholder="Search $5 VPS, WebSockets, RLS…"
									required
								/>
								<button type="submit" class="btn btn-primary btn-sm">Ask</button>
							</form>
							<div class="ask-results" id="ask-results" aria-live="polite">
								<div class="note-empty">Try searching “$5 VPS” or “WebSocket”.</div>
							</div>
						</div>
					</div>
				</div>
			</section>

			<section class="section" id="examples">
				<div class="container">
					<div class="section-head">
						<h2 class="section-title">Built with Cakebase</h2>
					</div>

					<div class="examples-grid">
						<a class="example-card" href="/docs/examples-showcase">
							<span class="example-emoji" aria-hidden="true">📊</span>
							<h3>Beszel Monitor</h3>
							<p>Lightweight server metrics stored in WAL SQLite.</p>
						</a>
						<a class="example-card" href="/docs/from-pocketbase">
							<span class="example-emoji" aria-hidden="true">📝</span>
							<h3>Realtime Blog CMS</h3>
							<p>Collections, live SSE feeds, Markdown, and admin UI.</p>
						</a>
						<a class="example-card" href="/docs/from-supabase">
							<span class="example-emoji" aria-hidden="true">💬</span>
							<h3>Slack Clone</h3>
							<p>Channels, threads, presence, and tenant AST RLS.</p>
						</a>
						<a class="example-card" href="/docs/examples-showcase">
							<span class="example-emoji" aria-hidden="true">🚀</span>
							<h3>SaaS Starter</h3>
							<p>Auth, orgs, durable workflows, and encrypted secrets.</p>
						</a>
						<a class="example-card" href="/docs/realtime-and-games">
							<span class="example-emoji" aria-hidden="true">🔮</span>
							<h3>Neon Orb Arena</h3>
							<p>Multiplayer rooms on native Bun WebSockets.</p>
						</a>
						<a class="example-card" href="/docs/deploy-5-dollar-vps">
							<span class="example-emoji" aria-hidden="true">🖥️</span>
							<h3>$5 VPS Deploy Kit</h3>
							<p>One binary, systemd unit, and Caddy auto-HTTPS.</p>
						</a>
						<a class="example-card" href="/docs/examples-showcase#7-electron-sidecar-desktop-app-examples-electron-sidecar-app">
							<span class="example-emoji" aria-hidden="true">⚡</span>
							<h3>Electron Sidecar</h3>
							<p>Offline-first desktop notes with compiled sidecar.</p>
						</a>
						<a class="example-card" href="/docs/examples-showcase#8-in-process-bun-desktop-app-examples-bun-desktop-app">
							<span class="example-emoji" aria-hidden="true">🪟</span>
							<h3>Bun Desktop App</h3>
							<p>In-process Library Mode with Electrobun windows.</p>
						</a>
					</div>
				</div>
			</section>

			<section class="section section-alt" id="waitlist">
				<div class="container">
					<div class="waitlist-card">
						<h2 class="section-title">Cakebase Cloud</h2>
						<p class="section-desc">
							Self-host free forever, or join the waitlist for managed preview branches.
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
					<a href="/docs/quickstart">Quickstart</a>
					<a href="/docs/examples-showcase">Examples</a>
					<a href="/docs/deploy-5-dollar-vps">$5 VPS</a>
					<a href="/docs/gotchas">Gotchas</a>
					<a href="/_admin">Admin /_admin</a>
				</div>
				<div class="powered-badge">Powered by Cakebase • 66 MB Bun 1.5 binary</div>
			</div>
		</footer>

		<div class="confetti-layer" id="confetti-layer" aria-hidden="true"></div>
		<script type="module" src="/site.js"></script>
	</body>
</html>`;
}
