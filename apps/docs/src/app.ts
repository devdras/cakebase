import { DOCS_PAGES } from "./generated-docs.ts";
import { escapeHtml, highlightMatches, searchDocs } from "./search.ts";
import type { DocPage, SearchResult } from "./types.ts";

const THEME_KEY = "cakebase-docs-theme";

type EnvProfileKey = "local" | "hosted" | "vps";

interface EnvProfile {
	label: string;
	envFileName: string;
	envContent: string;
	command: string;
	proxySnippet: string;
}

const ENV_PROFILES: Record<EnvProfileKey, EnvProfile> = {
	local: {
		label: "Local Dev",
		envFileName: ".env.local",
		envContent: `NODE_ENV=development
CAKEBASE_PORT=8080
CAKEBASE_DATA_DIR=./.cakebase
ACCESS_MODE=direct
CAKEBASE_URL=http://127.0.0.1:8080
CAKEBASE_PROXY_SECRET=local-dev-secret`,
		command: `cakebase dev --port=8080 --data-dir=./.cakebase`,
		proxySnippet: `import { createNextProxy } from "@cakebase/sdk/proxy";

export const proxy = createNextProxy({
	targetUrl: process.env.CAKEBASE_URL!, // http://127.0.0.1:8080
	pathPrefix: "/api/cakebase",
	proxySecret: process.env.CAKEBASE_PROXY_SECRET,
});`,
	},
	hosted: {
		label: "Hosted Cluster",
		envFileName: ".env.hosted",
		envContent: `NODE_ENV=production
CAKEBASE_ROLE=api
CAKEBASE_DATABASE_URL=postgres://user:pass@db.internal:5432/cakebase
CAKEBASE_MASTER_KEY=<64-hex-chars>
ACCESS_MODE=proxy_only
ALLOWED_ORIGINS=https://app.example.com
CAKEBASE_URL=https://api.example.com
CAKEBASE_PROXY_SECRET=<strong-random-secret>`,
		command: `cakebase serve --role=api --port=8080`,
		proxySnippet: `import { createNextProxy } from "@cakebase/sdk/proxy";

export const proxy = createNextProxy({
	targetUrl: process.env.CAKEBASE_URL!, // https://api.example.com
	pathPrefix: "/api/cakebase",
	proxySecret: process.env.CAKEBASE_PROXY_SECRET,
});`,
	},
	vps: {
		label: "$5 VPS",
		envFileName: ".env.vps",
		envContent: `NODE_ENV=production
CAKEBASE_MASTER_KEY=<64-hex-chars>
ACCESS_MODE=proxy_only
CAKEBASE_PROXY_SECRET=<strong-random-secret>
ALLOWED_ORIGINS=https://app.example.com
CAKEBASE_URL=https://api.example.com`,
		command: `# systemd (examples/vps-5-dollar-deploy/deploy/cakebase.service)
/usr/local/bin/cakebase serve --role=all --host=127.0.0.1 --port=8080 --data-dir=/var/lib/cakebase`,
		proxySnippet: `# Caddyfile (auto Let's Encrypt HTTPS + SSE flush_interval -1 + blocks /_admin*)
api.example.com {
	@admin path /_admin /_admin/*
	handle @admin {
		respond "Forbidden: use ssh -L 8080:127.0.0.1:8080" 403
	}
	handle {
		reverse_proxy 127.0.0.1:8080 {
			flush_interval -1
		}
	}
}`,
	},
};

const CAKEY_LOGO_SVG = `<svg class="brand-cake-svg" viewBox="0 0 64 64" width="28" height="28" aria-hidden="true">
	<path d="M11 39 C9 28 16 19 32 19 C48 19 55 28 53 39 Z" fill="#e5a352" stroke="#a86524" stroke-width="1.7" stroke-linejoin="round"/>
	<ellipse cx="19.5" cy="33.8" rx="3" ry="1.7" fill="#e86f6f" opacity="0.45"/>
	<ellipse cx="44.5" cy="33.8" rx="3" ry="1.7" fill="#e86f6f" opacity="0.45"/>
	<circle cx="25" cy="31" r="2.6" fill="#3b2314"/>
	<circle cx="24.1" cy="30.1" r="0.95" fill="#ffffff"/>
	<circle cx="39" cy="31" r="2.6" fill="#3b2314"/>
	<circle cx="38.1" cy="30.1" r="0.95" fill="#ffffff"/>
	<path d="M28.6 33.4 Q32 36.8 35.4 33.4" fill="none" stroke="#3b2314" stroke-width="2" stroke-linecap="round"/>
	<path d="M14 38 L50 38 L45.5 54.5 C44.8 56.8 42 58 32 58 C22 58 19.2 56.8 18.5 54.5 Z" fill="#f4e4d0" stroke="#b89060" stroke-width="1.8" stroke-linejoin="round"/>
	<g stroke="#c9a275" stroke-width="1.5" stroke-linecap="round" opacity="0.72">
		<line x1="22" y1="41" x2="24" y2="55"/>
		<line x1="32" y1="42" x2="32" y2="56"/>
		<line x1="42" y1="41" x2="40" y2="55"/>
	</g>
	<path d="M11 23 C10 17 15 13 22 12 C24 7.5 31 5.5 36 8 C35 10.5 38 11.5 41 12 C48 13.2 54 17.5 53 23 C53 26.2 48.5 27 45 24.5 C42 27.2 37.5 27.2 35 24.5 C32 27.5 28 27.5 25 24.5 C22 27.2 17.5 27.2 15 24.5 C12 26.8 11 26 11 23 Z" fill="#fff7f2" stroke="#dfb9ab" stroke-width="1.4" stroke-linejoin="round"/>
	<rect x="19" y="16" width="5" height="2.2" rx="1.1" transform="rotate(-22 21.5 17.1)" fill="#ff5c8a"/>
	<rect x="29" y="11" width="5" height="2.2" rx="1.1" transform="rotate(14 31.5 12.1)" fill="#ffd60a"/>
	<rect x="39" y="14" width="5" height="2.2" rx="1.1" transform="rotate(-18 41.5 15.1)" fill="#38bdf8"/>
	<rect x="42" y="20" width="4.6" height="2.1" rx="1.05" transform="rotate(28 44.3 21.05)" fill="#34d399"/>
	<rect x="23" y="21" width="4.6" height="2.1" rx="1.05" transform="rotate(20 25.3 22.05)" fill="#a78bfa"/>
</svg>`;

function getInitialTheme(): "dark" | "light" {
	try {
		const saved = localStorage.getItem(THEME_KEY);
		if (saved === "light" || saved === "dark") return saved;
	} catch {
		// ignore storage errors
	}
	return "dark";
}

function applyTheme(theme: "dark" | "light"): void {
	document.documentElement.setAttribute("data-theme", theme);
	try {
		localStorage.setItem(THEME_KEY, theme);
	} catch {
		// ignore storage errors
	}
}

function getSlugFromLocation(): string {
	const pathname = window.location.pathname;
	const match = pathname.match(/^\/docs\/([^/]+)\/?$/);
	if (match && match[1]) {
		const decoded = decodeURIComponent(match[1]);
		if (DOCS_PAGES.some((p) => p.slug === decoded)) {
			return decoded;
		}
	}
	return DOCS_PAGES[0]?.slug ?? "introduction";
}

function findPage(slug: string): DocPage {
	return DOCS_PAGES.find((p) => p.slug === slug) ?? DOCS_PAGES[0];
}

function groupBySection(pages: readonly DocPage[]): Array<{ section: string; pages: DocPage[] }> {
	const groups = new Map<string, DocPage[]>();
	for (const page of pages) {
		const list = groups.get(page.section) ?? [];
		list.push(page);
		groups.set(page.section, list);
	}
	return Array.from(groups.entries()).map(([section, items]) => ({ section, pages: items }));
}

function renderCopyButton(codeText: string): HTMLButtonElement {
	const btn = document.createElement("button");
	btn.type = "button";
	btn.className = "copy-btn";
	btn.textContent = "Copy";
	btn.addEventListener("click", async () => {
		try {
			await navigator.clipboard.writeText(codeText);
		} catch {
			const ta = document.createElement("textarea");
			ta.value = codeText;
			ta.style.position = "fixed";
			ta.style.opacity = "0";
			document.body.appendChild(ta);
			ta.select();
			document.execCommand("copy");
			ta.remove();
		}
		btn.textContent = "Copied!";
		btn.classList.add("copied");
		window.setTimeout(() => {
			btn.textContent = "Copy";
			btn.classList.remove("copied");
		}, 1600);
	});
	return btn;
}

function enhanceCodeBlocks(root: HTMLElement): void {
	const blocks = root.querySelectorAll("pre");
	for (const pre of blocks) {
		if (pre.parentElement?.classList.contains("code-block-wrap")) continue;
		const wrap = document.createElement("div");
		wrap.className = "code-block-wrap";
		pre.parentNode?.insertBefore(wrap, pre);
		wrap.appendChild(pre);
		const codeEl = pre.querySelector("code");
		wrap.appendChild(renderCopyButton(codeEl?.textContent ?? pre.textContent ?? ""));
	}
}

function mountDocTabs(root: HTMLElement): void {
	const containers = root.querySelectorAll<HTMLElement>("[data-tabs]");
	for (const container of containers) {
		const panels = Array.from(container.children).filter(
			(el): el is HTMLElement => el instanceof HTMLElement && el.hasAttribute("data-tab"),
		);
		if (panels.length === 0) continue;

		container.classList.add("doc-tabs");
		const tabList = document.createElement("div");
		tabList.className = "doc-tabs-bar";
		tabList.setAttribute("role", "tablist");

		const buttons: HTMLButtonElement[] = [];

		const activate = (index: number) => {
			for (let i = 0; i < panels.length; i++) {
				const isActive = i === index;
				panels[i].hidden = !isActive;
				buttons[i].classList.toggle("active", isActive);
				buttons[i].setAttribute("aria-selected", String(isActive));
			}
		};

		panels.forEach((panel, index) => {
			const label = panel.getAttribute("data-tab") ?? `Tab ${index + 1}`;
			panel.classList.add("doc-tab-panel");
			panel.setAttribute("role", "tabpanel");

			const btn = document.createElement("button");
			btn.type = "button";
			btn.className = "doc-tab-btn";
			btn.setAttribute("role", "tab");
			btn.textContent = label;
			btn.addEventListener("click", () => activate(index));
			buttons.push(btn);
			tabList.appendChild(btn);
		});

		container.insertBefore(tabList, panels[0]);
		activate(0);
	}
}

function mountEnvWidgets(root: HTMLElement): void {
	const placeholders = root.querySelectorAll<HTMLElement>("[data-env-widget]");
	for (const host of placeholders) {
		let active: EnvProfileKey = "local";
		host.className = "env-widget";

		const render = () => {
			const profile = ENV_PROFILES[active];
			host.innerHTML = `
				<div class="env-tabs" role="tablist" aria-label="Environment configuration">
					${(["local", "hosted", "vps"] as EnvProfileKey[])
						.map(
							(key) => `
						<button
							type="button"
							role="tab"
							aria-selected="${active === key}"
							class="env-tab${active === key ? " active" : ""}"
							data-env-tab="${key}"
						>${escapeHtml(ENV_PROFILES[key].label)}</button>`,
						)
						.join("")}
				</div>
				<div class="env-panel" role="tabpanel">
					<div class="env-panel-label">${escapeHtml(profile.envFileName)}</div>
					<pre><code>${escapeHtml(profile.envContent)}</code></pre>
					<div class="env-panel-label">Start Command</div>
					<pre><code>${escapeHtml(profile.command)}</code></pre>
					<div class="env-panel-label">Proxy / Edge Config</div>
					<pre><code>${escapeHtml(profile.proxySnippet)}</code></pre>
				</div>
			`;
			enhanceCodeBlocks(host);
			for (const btn of host.querySelectorAll<HTMLButtonElement>("[data-env-tab]")) {
				btn.addEventListener("click", () => {
					const next = btn.dataset.envTab as EnvProfileKey | undefined;
					if (next && next !== active) {
						active = next;
						render();
					}
				});
			}
		};

		render();
	}
}

function mountDocsApp(): void {
	const root = document.getElementById("app");
	if (!root) return;

	let currentTheme = getInitialTheme();
	applyTheme(currentTheme);

	let currentSlug = getSlugFromLocation();
	let drawerOpen = false;
	let searchOpen = false;
	let searchQuery = "";
	let searchResults: SearchResult[] = searchDocs(DOCS_PAGES, "");
	let selectedIndex = 0;
	let tocObserver: IntersectionObserver | null = null;

	const sectionGroups = groupBySection(DOCS_PAGES);

	root.innerHTML = `
		<header class="topbar">
			<div class="topbar-left">
				<button type="button" class="icon-btn mobile-menu-btn" id="menu-toggle" aria-label="Toggle navigation">☰</button>
				<a class="brand" href="/docs" data-nav-slug="${DOCS_PAGES[0]?.slug ?? "introduction"}">
					${CAKEY_LOGO_SVG}
					<span>Cakebase Docs</span>
					<span class="brand-badge">Bun 1.5</span>
				</a>
			</div>
			<div class="topbar-actions">
				<a class="icon-btn home-link" href="/">Home</a>
				<button type="button" class="search-trigger" id="search-open" aria-label="Search documentation">
					<span class="search-label">Search docs…</span>
					<span class="kbd">⌘K</span>
				</button>
				<button type="button" class="icon-btn" id="theme-toggle" aria-label="Toggle color theme">
					${currentTheme === "dark" ? "Light" : "Dark"}
				</button>
			</div>
		</header>
		<div class="sidebar-backdrop" id="sidebar-backdrop"></div>
		<div class="layout">
			<nav class="sidebar" id="sidebar" aria-label="Documentation navigation">
				${sectionGroups
					.map(
						(g) => `
					<div class="nav-group">
						<h3 class="nav-group-title">${escapeHtml(g.section)}</h3>
						<ul class="nav-list">
							${g.pages
								.map(
									(p) =>
										`<li><a class="nav-link" href="/docs/${encodeURIComponent(p.slug)}" data-nav-slug="${escapeHtml(p.slug)}">${escapeHtml(p.title)}</a></li>`,
								)
								.join("")}
						</ul>
					</div>`,
					)
					.join("")}
			</nav>
			<main class="content-wrap">
				<article class="article" id="article"></article>
			</main>
			<aside class="toc" id="toc" aria-label="On this page"></aside>
		</div>
		<div class="modal-backdrop" id="search-backdrop" hidden>
			<div class="search-modal" role="dialog" aria-modal="true" aria-label="Search documentation">
				<div class="search-input-row">
					<input
						type="search"
						id="search-input"
						class="search-input"
						placeholder="Search guides, CLI flags, env vars, gotchas…"
						autocomplete="off"
					/>
					<button type="button" class="icon-btn" id="search-close" aria-label="Close search">Esc</button>
				</div>
				<div class="search-results" id="search-results"></div>
				<div class="search-footer">
					<span>↑↓ Navigate · Enter Open · Esc Close</span>
					<span id="search-count"></span>
				</div>
			</div>
		</div>
	`;

	const sidebarEl = document.getElementById("sidebar")!;
	const sidebarBackdrop = document.getElementById("sidebar-backdrop")!;
	const articleEl = document.getElementById("article")!;
	const tocEl = document.getElementById("toc")!;
	const themeBtn = document.getElementById("theme-toggle")!;
	const menuBtn = document.getElementById("menu-toggle")!;
	const searchBackdrop = document.getElementById("search-backdrop")!;
	const searchInput = document.getElementById("search-input") as HTMLInputElement;
	const searchResultsEl = document.getElementById("search-results")!;
	const searchCountEl = document.getElementById("search-count")!;

	const setDrawer = (open: boolean) => {
		drawerOpen = open;
		sidebarEl.classList.toggle("open", open);
		sidebarBackdrop.classList.toggle("open", open);
	};

	const renderSearchResults = () => {
		searchResults = searchDocs(DOCS_PAGES, searchQuery, 12);
		if (selectedIndex >= searchResults.length) {
			selectedIndex = Math.max(0, searchResults.length - 1);
		}
		searchCountEl.textContent = `${searchResults.length} result${searchResults.length === 1 ? "" : "s"}`;

		if (searchResults.length === 0) {
			searchResultsEl.innerHTML = `<div class="search-empty">No docs matched “${escapeHtml(searchQuery)}”. Try “$5 VPS”, “PocketBase”, or “423”.</div>`;
			return;
		}

		searchResultsEl.innerHTML = searchResults
			.map((res, idx) => {
				const snippetText = res.snippet || res.page.summary;
				return `
				<button
					type="button"
					class="search-result${idx === selectedIndex ? " selected" : ""}"
					data-result-slug="${escapeHtml(res.page.slug)}"
					data-result-index="${idx}"
				>
					<div class="search-result-head">
						<span class="search-result-title">${highlightMatches(res.page.title, searchQuery)}</span>
						<span class="search-result-section">${escapeHtml(res.page.section)}</span>
					</div>
					<div class="search-result-snippet">${highlightMatches(snippetText, searchQuery)}</div>
				</button>`;
			})
			.join("");

		for (const btn of searchResultsEl.querySelectorAll<HTMLButtonElement>("[data-result-slug]")) {
			btn.addEventListener("click", () => {
				const slug = btn.dataset.resultSlug;
				if (slug) {
					closeSearch();
					navigate(slug);
				}
			});
		}
	};

	const openSearch = () => {
		searchOpen = true;
		searchBackdrop.hidden = false;
		selectedIndex = 0;
		renderSearchResults();
		window.requestAnimationFrame(() => {
			searchInput.focus();
			searchInput.select();
		});
	};

	const closeSearch = () => {
		searchOpen = false;
		searchBackdrop.hidden = true;
	};

	const observeHeadings = (page: DocPage) => {
		if (tocObserver) {
			tocObserver.disconnect();
			tocObserver = null;
		}
		const tocLinks = Array.from(tocEl.querySelectorAll<HTMLAnchorElement>(".toc-link"));
		if (tocLinks.length === 0 || page.headings.length === 0) return;

		const setActive = (id: string) => {
			for (const link of tocLinks) {
				link.classList.toggle("active", link.dataset.tocId === id);
			}
		};

		setActive(page.headings[0].id);

		tocObserver = new IntersectionObserver(
			(entries) => {
				const visible = entries
					.filter((e) => e.isIntersecting)
					.sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
				if (visible[0]?.target.id) {
					setActive(visible[0].target.id);
				}
			},
			{ rootMargin: "-70px 0px -65% 0px", threshold: 0 },
		);

		for (const heading of page.headings) {
			const el = document.getElementById(heading.id);
			if (el) tocObserver.observe(el);
		}
	};

	const renderPage = (slug: string) => {
		const page = findPage(slug);
		currentSlug = page.slug;
		document.title = `${page.title} — Cakebase Docs`;

		for (const link of sidebarEl.querySelectorAll<HTMLAnchorElement>("[data-nav-slug]")) {
			link.classList.toggle("active", link.dataset.navSlug === page.slug);
		}

		const idx = DOCS_PAGES.findIndex((p) => p.slug === page.slug);
		const prev = idx > 0 ? DOCS_PAGES[idx - 1] : null;
		const next = idx >= 0 && idx < DOCS_PAGES.length - 1 ? DOCS_PAGES[idx + 1] : null;

		articleEl.innerHTML = `
			<div class="page-kicker">${escapeHtml(page.section)}</div>
			<h1 class="page-title">${escapeHtml(page.title)}</h1>
			<p class="page-summary">${escapeHtml(page.summary)}</p>
			<div class="markdown-body">${page.html}</div>
			<section class="feedback-bar" id="feedback-bar" aria-label="Page feedback">
				<div class="feedback-prompt">
					<span class="feedback-title">Was this page helpful?</span>
					<div class="feedback-actions">
						<button type="button" class="feedback-btn" data-helpful="true" aria-label="Yes, this page was helpful">👍 Yes</button>
						<button type="button" class="feedback-btn" data-helpful="false" aria-label="No, this page needs improvement">👎 No</button>
					</div>
				</div>
				<div class="feedback-status" id="feedback-status" aria-live="polite"></div>
			</section>
			<nav class="pager" aria-label="Page pagination">
				${
					prev
						? `<a class="pager-link prev" href="/docs/${encodeURIComponent(prev.slug)}" data-nav-slug="${escapeHtml(prev.slug)}">
							<span class="pager-label">← Previous</span>
							<span class="pager-title">${escapeHtml(prev.title)}</span>
						</a>`
						: "<div></div>"
				}
				${
					next
						? `<a class="pager-link next" href="/docs/${encodeURIComponent(next.slug)}" data-nav-slug="${escapeHtml(next.slug)}">
							<span class="pager-label">Next →</span>
							<span class="pager-title">${escapeHtml(next.title)}</span>
						</a>`
						: ""
				}
			</nav>
		`;

		mountEnvWidgets(articleEl);
		mountDocTabs(articleEl);
		enhanceCodeBlocks(articleEl);

		const feedbackBar = articleEl.querySelector<HTMLElement>("#feedback-bar");
		const feedbackStatus = articleEl.querySelector<HTMLElement>("#feedback-status");
		if (feedbackBar && feedbackStatus) {
			const buttons = feedbackBar.querySelectorAll<HTMLButtonElement>(".feedback-btn");
			for (const btn of buttons) {
				btn.addEventListener("click", async () => {
					const helpful = btn.dataset.helpful === "true";
					for (const b of buttons) {
						b.disabled = true;
						b.classList.toggle("selected", b === btn);
					}
					feedbackStatus.textContent = "Sending feedback…";
					try {
						const res = await fetch("/v1/rpc/site.submitDocsFeedback", {
							method: "POST",
							headers: { "Content-Type": "application/json" },
							body: JSON.stringify({ slug: page.slug, helpful }),
						});
						if (res.ok) {
							const data = (await res.json()) as {
								ok?: boolean;
								result?: { helpfulCount?: number; notHelpfulCount?: number };
							};
							const h = data.result?.helpfulCount;
							if (typeof h === "number") {
								feedbackStatus.textContent = `Thanks! Baked your feedback into Cakebase (${h} helpful).`;
							} else {
								feedbackStatus.textContent = "Thanks for the feedback!";
							}
						} else {
							feedbackStatus.textContent =
								"Thanks for the feedback! (Running in standalone docs mode.)";
						}
					} catch {
						feedbackStatus.textContent =
							"Thanks for the feedback! (Running in standalone docs mode.)";
					}
				});
			}
		}

		if (page.headings.length > 0) {
			tocEl.innerHTML = `
				<h4 class="toc-title">On this page</h4>
				<ul class="toc-list">
					${page.headings
						.map(
							(h) =>
								`<li><a class="toc-link level-${h.level}" href="#${escapeHtml(h.id)}" data-toc-id="${escapeHtml(h.id)}">${escapeHtml(h.text)}</a></li>`,
						)
						.join("")}
				</ul>
			`;
		} else {
			tocEl.innerHTML = "";
		}

		observeHeadings(page);
	};

	const navigate = (slug: string, push = true) => {
		const target = findPage(slug);
		const url = `/docs/${encodeURIComponent(target.slug)}`;
		if (push && window.location.pathname !== url) {
			window.history.pushState({ slug: target.slug }, "", url);
		}
		renderPage(target.slug);
		setDrawer(false);
		window.scrollTo({ top: 0, behavior: "smooth" });
	};

	// Delegate internal /docs/<slug> navigation links
	document.addEventListener("click", (ev) => {
		const target = ev.target as HTMLElement | null;
		const anchor = target?.closest("a");
		if (!anchor) return;
		if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;

		const navSlug = anchor.dataset.navSlug;
		if (navSlug) {
			ev.preventDefault();
			navigate(navSlug);
			return;
		}

		const href = anchor.getAttribute("href");
		if (href && /^\/docs\/([^/#?]+)$/.test(href)) {
			const match = href.match(/^\/docs\/([^/#?]+)$/);
			if (match?.[1]) {
				const slug = decodeURIComponent(match[1]);
				if (DOCS_PAGES.some((p) => p.slug === slug)) {
					ev.preventDefault();
					navigate(slug);
				}
			}
		}
	});

	window.addEventListener("popstate", () => {
		renderPage(getSlugFromLocation());
	});

	themeBtn.addEventListener("click", () => {
		currentTheme = currentTheme === "dark" ? "light" : "dark";
		applyTheme(currentTheme);
		themeBtn.textContent = currentTheme === "dark" ? "Light" : "Dark";
	});

	menuBtn.addEventListener("click", () => setDrawer(!drawerOpen));
	sidebarBackdrop.addEventListener("click", () => setDrawer(false));

	document.getElementById("search-open")?.addEventListener("click", openSearch);
	document.getElementById("search-close")?.addEventListener("click", closeSearch);
	searchBackdrop.addEventListener("click", (ev) => {
		if (ev.target === searchBackdrop) closeSearch();
	});

	searchInput.addEventListener("input", () => {
		searchQuery = searchInput.value;
		selectedIndex = 0;
		renderSearchResults();
	});

	document.addEventListener("keydown", (ev) => {
		const isCmdK = (ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === "k";
		const targetTag = (ev.target as HTMLElement | null)?.tagName?.toLowerCase();
		const inInput = targetTag === "input" || targetTag === "textarea";

		if (isCmdK) {
			ev.preventDefault();
			if (searchOpen) {
				closeSearch();
			} else {
				openSearch();
			}
			return;
		}

		if (!searchOpen && ev.key === "/" && !inInput) {
			ev.preventDefault();
			openSearch();
			return;
		}

		if (!searchOpen) return;

		if (ev.key === "Escape") {
			ev.preventDefault();
			closeSearch();
			return;
		}

		if (ev.key === "ArrowDown") {
			ev.preventDefault();
			if (searchResults.length > 0) {
				selectedIndex = (selectedIndex + 1) % searchResults.length;
				renderSearchResults();
				searchResultsEl
					.querySelector(`[data-result-index="${selectedIndex}"]`)
					?.scrollIntoView({ block: "nearest" });
			}
			return;
		}

		if (ev.key === "ArrowUp") {
			ev.preventDefault();
			if (searchResults.length > 0) {
				selectedIndex = (selectedIndex - 1 + searchResults.length) % searchResults.length;
				renderSearchResults();
				searchResultsEl
					.querySelector(`[data-result-index="${selectedIndex}"]`)
					?.scrollIntoView({ block: "nearest" });
			}
			return;
		}

		if (ev.key === "Enter") {
			ev.preventDefault();
			const picked = searchResults[selectedIndex];
			if (picked) {
				closeSearch();
				navigate(picked.page.slug);
			}
		}
	});

	renderPage(currentSlug);
}

mountDocsApp();
