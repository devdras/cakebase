import { CAKEY_HERO_SVG, CAKEY_ICON_SVG, CAKEY_MINI_SVG } from "./mascot.ts";

export function renderLandingHtml(): string {
	return `<!doctype html>
<html lang="en" data-theme="dark">
	<head>
		<meta charset="utf-8" />
		<meta name="viewport" content="width=device-width, initial-scale=1" />
		<title>Cakebase — The Bun backend in one file</title>
		<meta
			name="description"
			content="Database, auth, storage, realtime, and an admin UI. Zero Docker locally, deploys on a $5 VPS."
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
						The Bun backend <span class="accent-text">in one file.</span>
					</h1>
					<p class="hero-sub">
						Database, auth, storage, realtime, and an admin UI. Zero Docker locally, deploys on a
						$5 VPS.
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
						<a class="btn btn-primary" href="/docs/quickstart">Quickstart →</a>
						<a class="btn btn-secondary" href="/docs">Docs</a>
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
							<h3>Database</h3>
							<p>SQLite locally, branching, swap to Postgres anytime.</p>
						</div>
						<div class="benefit-card">
							<span class="benefit-icon" aria-hidden="true">🎛️</span>
							<h3>Admin UI</h3>
							<p>Visual collections, records, and logs at <code>/_admin</code>.</p>
						</div>
						<div class="benefit-card">
							<span class="benefit-icon" aria-hidden="true">🔐</span>
							<h3>Auth</h3>
							<p>Passwords, OAuth, passkeys, TOTP, and RLS.</p>
						</div>
						<div class="benefit-card">
							<span class="benefit-icon" aria-hidden="true">🖼️</span>
							<h3>Storage</h3>
							<p>Disk or S3 uploads with image resizing.</p>
						</div>
						<div class="benefit-card">
							<span class="benefit-icon" aria-hidden="true">⚡</span>
							<h3>Realtime</h3>
							<p>Native Bun WebSockets and live SSE streams.</p>
						</div>
						<div class="benefit-card">
							<span class="benefit-icon" aria-hidden="true">🔁</span>
							<h3>Workflows</h3>
							<p>Queues, cron jobs, and durable step retries.</p>
						</div>
					</div>
				</div>
			</section>

			<section class="section" id="quickstart">
				<div class="container">
					<div class="section-head">
						<h2 class="section-title">Quickstart in 3 steps</h2>
					</div>

					<div class="code-preview">
						<div class="code-tabs" role="tablist" aria-label="Quickstart steps">
							<button type="button" class="code-tab active" role="tab" aria-selected="true" data-step="start">
								1. Start
							</button>
							<button type="button" class="code-tab" role="tab" aria-selected="false" data-step="collection">
								2. Create collection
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
						<h2 class="section-title">Live demo</h2>
					</div>

					<div class="playground-grid">
						<div class="play-card">
							<div class="play-card-head">
								<div class="play-title-group">
									<h3>Note Board</h3>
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
										placeholder="Say hello live…"
										required
									/>
									<button type="submit" class="btn btn-primary btn-sm">Post</button>
								</div>
								<div class="note-meta-row">
									<div class="swatch-row" role="radiogroup" aria-label="Note color">
										<button type="button" class="swatch active" data-color="strawberry" aria-label="Strawberry"></button>
										<button type="button" class="swatch" data-color="buttercream" aria-label="Buttercream"></button>
										<button type="button" class="swatch" data-color="mint" aria-label="Mint"></button>
										<button type="button" class="swatch" data-color="peach" aria-label="Peach"></button>
										<button type="button" class="swatch" data-color="blueberry" aria-label="Blueberry"></button>
									</div>
									<input
										type="text"
										id="note-author"
										class="input input-compact"
										maxlength="32"
										placeholder="Name (optional)"
									/>
								</div>
							</form>

							<div class="notes-board" id="notes-board" aria-live="polite">
								<div class="note-empty">No notes yet.</div>
							</div>
						</div>

						<div class="play-card">
							<div class="play-card-head">
								<h3>Search Docs</h3>
							</div>
							<form class="ask-form" id="ask-form">
								<input
									type="search"
									id="ask-input"
									class="input"
									placeholder="$5 VPS, WebSocket, RLS…"
									required
								/>
								<button type="submit" class="btn btn-primary btn-sm">Ask</button>
							</form>
							<div class="ask-results" id="ask-results" aria-live="polite">
								<div class="note-empty">Try “$5 VPS” or “WebSocket”.</div>
							</div>
						</div>
					</div>
				</div>
			</section>

			<section class="section" id="examples">
				<div class="container">
					<div class="section-head">
						<h2 class="section-title">Examples</h2>
					</div>

					<div class="examples-grid">
						<a class="example-card" href="/docs/examples-showcase">
							<span class="example-emoji" aria-hidden="true">📊</span>
							<h3>Beszel Monitor</h3>
							<p>Server metrics in WAL SQLite.</p>
						</a>
						<a class="example-card" href="/docs/from-pocketbase">
							<span class="example-emoji" aria-hidden="true">📝</span>
							<h3>Realtime Blog CMS</h3>
							<p>Collections, SSE feeds, and Markdown.</p>
						</a>
						<a class="example-card" href="/docs/from-supabase">
							<span class="example-emoji" aria-hidden="true">💬</span>
							<h3>Slack Clone</h3>
							<p>Channels, threads, presence, and RLS.</p>
						</a>
						<a class="example-card" href="/docs/examples-showcase">
							<span class="example-emoji" aria-hidden="true">🚀</span>
							<h3>SaaS Starter</h3>
							<p>Auth, orgs, workflows, and secrets.</p>
						</a>
						<a class="example-card" href="/docs/realtime-and-games">
							<span class="example-emoji" aria-hidden="true">🔮</span>
							<h3>Neon Orb Arena</h3>
							<p>Multiplayer rooms on Bun WebSockets.</p>
						</a>
						<a class="example-card" href="/docs/deploy-5-dollar-vps">
							<span class="example-emoji" aria-hidden="true">🖥️</span>
							<h3>$5 VPS Deploy Kit</h3>
							<p>Single binary, systemd, and Caddy.</p>
						</a>
						<a class="example-card" href="/docs/examples-showcase#7-electron-sidecar-desktop-app-examples-electron-sidecar-app">
							<span class="example-emoji" aria-hidden="true">⚡</span>
							<h3>Electron Sidecar</h3>
							<p>Offline desktop notes with sidecar.</p>
						</a>
						<a class="example-card" href="/docs/examples-showcase#8-in-process-bun-desktop-app-examples-bun-desktop-app">
							<span class="example-emoji" aria-hidden="true">🪟</span>
							<h3>Bun Desktop App</h3>
							<p>In-process library mode with Electrobun.</p>
						</a>
					</div>
				</div>
			</section>

			<section class="section section-alt" id="waitlist">
				<div class="container">
					<div class="waitlist-row">
						<span class="waitlist-label"><strong>Cakebase Cloud</strong> — managed preview branches.</span>
						<form class="waitlist-form" id="waitlist-form">
							<input
								type="email"
								id="waitlist-email"
								class="input"
								placeholder="you@awesome.dev"
								required
							/>
							<button type="submit" class="btn btn-primary btn-sm">Join</button>
						</form>
					</div>
					<div class="waitlist-status" id="waitlist-status" role="status" aria-live="polite"></div>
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
					<a href="/_admin">Admin</a>
				</div>
				<div class="powered-badge">Built on Bun 1.5</div>
			</div>
		</footer>

		<div class="confetti-layer" id="confetti-layer" aria-hidden="true"></div>
		<script type="module" src="/site.js"></script>
	</body>
</html>`;
}
