const THEME_KEY = "cakebase-theme";

const INSTALL_COMMANDS: Record<string, string> = {
	binary: "bun compile packages/cli/src/main.ts --outfile cakebase",
	library: 'import { createCakebase } from "@cakebase/core";',
	daemon: "cakebase dev --port=8080 --data-dir=./.cakebase",
};

interface TourSlide {
	title: string;
	description: string;
	docHref: string;
	code: string;
}

const TOUR_SLIDES: Record<string, TourSlide> = {
	dual: {
		title: "One core, two effortless modes",
		description:
			"Embed Cakebase directly inside your Bun HTTP server with createCakebase(), or compile the entire backend into a single 66 MB AOT binary.",
		docHref: "/docs/getting-started",
		code: `import { createCakebase, defineRpc } from "@cakebase/core";
import { z } from "zod";

const greet = defineRpc({
	name: "hello.bake",
	input: z.object({ name: z.string() }),
	handler: async ({ name }) => ({ msg: \`Fresh cake for \${name}!\` }),
});

const app = await createCakebase({
	dataDir: "./.cakebase",
	rpcs: [greet],
});

// Run in-process with Bun.serve, or compile to a single binary:
// $ bun compile packages/cli/src/main.ts --outfile cakebase
await app.start();`,
	},
	auth: {
		title: "Argon2id auth & sandboxed AST RLS",
		description:
			"Built-in Bun.password Argon2id hashing, branch-scoped JWTs, and a zero-eval AST row-level security engine that isolates tenants and branches automatically.",
		docHref: "/docs/from-supabase",
		code: `// Declarative collection schema with sandboxed AST RLS
export const notes = {
	name: "notes",
	fields: [
		{ name: "title", type: "text", required: true },
		{ name: "owner_id", type: "text", required: true },
		{ name: "is_public", type: "boolean", defaultValue: false },
	],
	rls: {
		read: "is_public == true || owner_id == auth.userId",
		write: "owner_id == auth.userId",
		delete: "owner_id == auth.userId",
	},
};`,
	},
	workflows: {
		title: "Durable, replay-safe workflows",
		description:
			"No hidden DB triggers or hooks — declare explicit workflows with step.run, step.sleep, and step.waitForEvent backed by SQLite WAL.",
		docHref: "/docs/examples-showcase",
		code: `import { defineWorkflow } from "@cakebase/core";

export const waitlistWelcome = defineWorkflow({
	name: "waitlistWelcome",
	async run(ctx, step) {
		await step.run("send_welcome", async () => {
			// On non-main branches, emails are trapped in
			// _cakebase_branch_sink automatically!
			return sendWelcomeEmail(ctx.input.email, ctx.branch);
		});

		await step.sleep("follow_up_delay", 86_400_000);
		await step.waitForEvent("verified", {
			event: "email.verified",
			timeoutMs: 604_800_000,
		});
	},
});`,
	},
	realtime: {
		title: "Native Bun.serve WebSockets & SSE",
		description:
			"Zero-dependency pub/sub rooms isolated by branch and tenant via branchTopic(), plus SSE streaming for collection updates.",
		docHref: "/docs/realtime-and-games",
		code: `import { branchTopic } from "@cakebase/core";

extraWebSockets: (wsRouter) => {
	wsRouter.add("/ws/playground", {
		open(ws) {
			const topic = branchTopic(ws.data.requestContext, "playground");
			ws.subscribe(topic);
			ws.send(JSON.stringify({ type: "init", topic }));
		},
		message(ws, raw) {
			const topic = branchTopic(ws.data.requestContext, "playground");
			ws.publish(topic, String(raw));
		},
	});
}`,
	},
	deploy: {
		title: "Local SQLite → $5 VPS with zero code changes",
		description:
			"Develop with zero Docker using 3-file WAL SQLite and APFS CoW branches, then flip .env and ship one binary behind Caddy and systemd.",
		docHref: "/docs/deploy-5-dollar-vps",
		code: `# .env.vps
NODE_ENV=production
CAKEBASE_MASTER_KEY=<64-hex-chars>
ACCESS_MODE=proxy_only
ALLOWED_ORIGINS=https://app.example.com

# Caddyfile (auto Let's Encrypt HTTPS + SSE flush)
api.example.com {
	reverse_proxy 127.0.0.1:8080 {
		flush_interval -1
	}
}`,
	},
};

const TOAST_MESSAGES = [
	"Baked fresh with Bun 1.5! ✨",
	"Zero Docker, 100% frosting!",
	"66 MB single AOT binary!",
	"APFS CoW branches go brrr!",
	"No DB triggers — just pure TS!",
];

function escapeHtml(input: string): string {
	return input
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;")
		.replaceAll("'", "&#39;");
}

function highlightCode(raw: string): string {
	const escaped = escapeHtml(raw);
	return escaped.replace(
		/(\/\/[^\n]*|#[^\n]*)|(&quot;[^&]*&quot;|&#39;[^&]*&#39;|`[^`]*`)|\b(import|export|from|const|async|await|return|new|true|false)\b|\b(\d[\d_]*)\b/g,
		(match, cmt, str, kw, num) => {
			if (cmt) return `<span class="tok-cmt">${cmt}</span>`;
			if (str) return `<span class="tok-str">${str}</span>`;
			if (kw) return `<span class="tok-kw">${kw}</span>`;
			if (num) return `<span class="tok-num">${num}</span>`;
			return match;
		},
	);
}

async function copyText(text: string, btn: HTMLButtonElement): Promise<void> {
	try {
		await navigator.clipboard.writeText(text);
	} catch {
		const ta = document.createElement("textarea");
		ta.value = text;
		ta.style.position = "fixed";
		ta.style.opacity = "0";
		document.body.appendChild(ta);
		ta.select();
		document.execCommand("copy");
		ta.remove();
	}
	const prev = btn.textContent;
	btn.textContent = "Copied!";
	btn.classList.add("copied");
	window.setTimeout(() => {
		btn.textContent = prev ?? "Copy";
		btn.classList.remove("copied");
	}, 1500);
}

function spawnConfetti(originX: number, originY: number, count = 20): void {
	const layer = document.getElementById("confetti-layer");
	if (!layer) return;
	const colors = ["#ff6ab5", "#ffd60a", "#5eead4", "#ff9f5a", "#ffaff3", "#818cf8"];
	for (let i = 0; i < count; i++) {
		const piece = document.createElement("span");
		piece.className = "confetti-piece";
		const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4;
		const dist = 60 + Math.random() * 110;
		const dx = Math.cos(angle) * dist;
		const dy = Math.sin(angle) * dist - 40;
		piece.style.left = `${originX}px`;
		piece.style.top = `${originY}px`;
		piece.style.background = colors[i % colors.length];
		piece.style.setProperty("--dx", `${dx.toFixed(1)}px`);
		piece.style.setProperty("--dy", `${dy.toFixed(1)}px`);
		piece.style.setProperty("--rot", `${Math.floor(Math.random() * 360)}deg`);
		layer.appendChild(piece);
		window.setTimeout(() => piece.remove(), 1000);
	}
}

interface SandboxNote {
	id?: string;
	author: string;
	message: string;
	color: string;
	created_at?: string;
}

function init(): void {
	// Theme toggle
	const themeBtn = document.getElementById("theme-toggle");
	const applyTheme = (theme: "dark" | "light") => {
		document.documentElement.setAttribute("data-theme", theme);
		if (themeBtn) themeBtn.textContent = theme === "dark" ? "Light" : "Dark";
		try {
			localStorage.setItem(THEME_KEY, theme);
		} catch {
			// ignore
		}
	};

	let initialTheme: "dark" | "light" = "dark";
	try {
		const saved = localStorage.getItem(THEME_KEY);
		if (saved === "light" || saved === "dark") initialTheme = saved;
	} catch {
		// ignore
	}
	applyTheme(initialTheme);
	themeBtn?.addEventListener("click", () => {
		const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
		applyTheme(next);
	});

	// Clickable Cakey bounce + confetti + toast
	const cakeyBtn = document.getElementById("cakey-btn");
	const cakeyToast = document.getElementById("cakey-toast");
	let toastIndex = 0;
	let toastTimer = 0;

	const triggerCakeyJoy = (customMessage?: string) => {
		if (!cakeyBtn) return;
		cakeyBtn.classList.remove("boing");
		void cakeyBtn.offsetWidth;
		cakeyBtn.classList.add("boing");
		const rect = cakeyBtn.getBoundingClientRect();
		spawnConfetti(rect.left + rect.width / 2, rect.top + rect.height / 2, 22);
		if (cakeyToast) {
			cakeyToast.textContent = customMessage ?? TOAST_MESSAGES[toastIndex % TOAST_MESSAGES.length];
			toastIndex++;
			cakeyToast.classList.add("visible");
			window.clearTimeout(toastTimer);
			toastTimer = window.setTimeout(() => cakeyToast.classList.remove("visible"), 2600);
		}
	};
	cakeyBtn?.addEventListener("click", () => triggerCakeyJoy());

	// Install command pill tabs
	const installCmdEl = document.getElementById("install-cmd");
	const installCopyBtn = document.getElementById("install-copy") as HTMLButtonElement | null;
	let activeInstallKey = "binary";
	for (const tab of document.querySelectorAll<HTMLButtonElement>(".install-tab")) {
		tab.addEventListener("click", () => {
			const key = tab.dataset.install ?? "binary";
			activeInstallKey = key;
			for (const t of document.querySelectorAll<HTMLButtonElement>(".install-tab")) {
				const selected = t === tab;
				t.classList.toggle("active", selected);
				t.setAttribute("aria-selected", String(selected));
			}
			if (installCmdEl) {
				installCmdEl.textContent = INSTALL_COMMANDS[key] ?? INSTALL_COMMANDS.binary;
			}
		});
	}
	installCopyBtn?.addEventListener("click", () => {
		void copyText(INSTALL_COMMANDS[activeInstallKey] ?? INSTALL_COMMANDS.binary, installCopyBtn);
	});

	// Interactive Tour tabs
	const tourTitle = document.getElementById("tour-title");
	const tourDesc = document.getElementById("tour-desc");
	const tourDocLink = document.getElementById("tour-doc-link") as HTMLAnchorElement | null;
	const tourCode = document.getElementById("tour-code");
	const tourCopyBtn = document.getElementById("tour-copy") as HTMLButtonElement | null;
	let activeTourKey = "dual";

	const renderTour = (key: string) => {
		const slide = TOUR_SLIDES[key] ?? TOUR_SLIDES.dual;
		activeTourKey = key;
		if (tourTitle) tourTitle.textContent = slide.title;
		if (tourDesc) tourDesc.textContent = slide.description;
		if (tourDocLink) tourDocLink.href = slide.docHref;
		if (tourCode) tourCode.innerHTML = highlightCode(slide.code);
	};
	renderTour("dual");

	for (const tab of document.querySelectorAll<HTMLButtonElement>(".tour-tab")) {
		tab.addEventListener("click", () => {
			const key = tab.dataset.tour ?? "dual";
			for (const t of document.querySelectorAll<HTMLButtonElement>(".tour-tab")) {
				const selected = t === tab;
				t.classList.toggle("active", selected);
				t.setAttribute("aria-selected", String(selected));
			}
			renderTour(key);
		});
	}
	tourCopyBtn?.addEventListener("click", () => {
		const slide = TOUR_SLIDES[activeTourKey] ?? TOUR_SLIDES.dual;
		void copyText(slide.code, tourCopyBtn);
	});

	// Animate benchmark bars when scrolled into view
	const barEls = document.querySelectorAll<HTMLElement>(".bench-fill[data-bar]");
	if ("IntersectionObserver" in window && barEls.length > 0) {
		const obs = new IntersectionObserver(
			(entries) => {
				for (const entry of entries) {
					if (entry.isIntersecting) {
						const el = entry.target as HTMLElement;
						el.style.width = `${el.dataset.bar ?? "80"}%`;
						obs.unobserve(el);
					}
				}
			},
			{ threshold: 0.25 },
		);
		for (const el of barEls) obs.observe(el);
	} else {
		for (const el of barEls) el.style.width = `${el.dataset.bar ?? "80"}%`;
	}

	// Live stats RPC
	const statVisitors = document.getElementById("stat-visitors");
	const statDocs = document.getElementById("stat-docs");
	const statNotes = document.getElementById("stat-notes");
	const statWaitlist = document.getElementById("stat-waitlist");

	const refreshLiveStats = async () => {
		try {
			const res = await fetch("/v1/rpc/site.getLiveStats", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: "{}",
			});
			if (!res.ok) return;
			const data = (await res.json()) as {
				result?: {
					activeVisitors?: number;
					docsCount?: number;
					notesCount?: number;
					waitlistCount?: number;
				};
			};
			if (data.result) {
				if (statVisitors && typeof data.result.activeVisitors === "number") {
					statVisitors.textContent = String(data.result.activeVisitors);
				}
				if (statDocs && typeof data.result.docsCount === "number") {
					statDocs.textContent = String(data.result.docsCount);
				}
				if (statNotes && typeof data.result.notesCount === "number") {
					statNotes.textContent = String(data.result.notesCount);
				}
				if (statWaitlist && typeof data.result.waitlistCount === "number") {
					statWaitlist.textContent = String(data.result.waitlistCount);
				}
			}
		} catch {
			// ignore transient error
		}
	};
	void refreshLiveStats();

	// Live WebSocket Frosting Note Board
	const notesBoard = document.getElementById("notes-board");
	const wsStatusText = document.getElementById("ws-status-text");
	const noteForm = document.getElementById("note-form") as HTMLFormElement | null;
	const noteAuthor = document.getElementById("note-author") as HTMLInputElement | null;
	const noteMessage = document.getElementById("note-message") as HTMLInputElement | null;
	const cheerBtn = document.getElementById("cheer-btn");
	let selectedColor = "strawberry";
	const notes: SandboxNote[] = [];

	const renderNotes = () => {
		if (!notesBoard) return;
		if (notes.length === 0) {
			notesBoard.innerHTML = `<div class="note-empty">No notes baked yet. Be the first!</div>`;
			return;
		}
		notesBoard.innerHTML = notes
			.slice(0, 20)
			.map(
				(n) => `
				<div class="note-tile" data-color="${escapeHtml(n.color)}">
					<div class="note-author">${escapeHtml(n.author || "Anon Baker")}</div>
					<div>${escapeHtml(n.message)}</div>
				</div>`,
			)
			.join("");
	};

	for (const swatch of document.querySelectorAll<HTMLButtonElement>(".swatch")) {
		swatch.addEventListener("click", () => {
			selectedColor = swatch.dataset.color ?? "strawberry";
			for (const s of document.querySelectorAll<HTMLButtonElement>(".swatch")) {
				s.classList.toggle("active", s === swatch);
			}
		});
	}

	let ws: WebSocket | null = null;
	const connectWs = () => {
		const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
		const socket = new WebSocket(`${proto}//${window.location.host}/ws/playground`);
		ws = socket;

		socket.addEventListener("open", () => {
			if (wsStatusText) wsStatusText.textContent = "Live";
		});

		socket.addEventListener("message", (ev) => {
			try {
				const msg = JSON.parse(String(ev.data)) as {
					type: string;
					visitors?: number;
					count?: number;
					notes?: SandboxNote[];
					note?: SandboxNote;
				};
				if (msg.type === "init") {
					if (statVisitors && typeof msg.visitors === "number") {
						statVisitors.textContent = String(msg.visitors);
					}
					notes.length = 0;
					if (Array.isArray(msg.notes)) notes.push(...msg.notes);
					renderNotes();
				} else if (msg.type === "visitors" && statVisitors && typeof msg.count === "number") {
					statVisitors.textContent = String(msg.count);
				} else if (msg.type === "note" && msg.note) {
					notes.unshift(msg.note);
					renderNotes();
					if (statNotes) {
						const cur = Number.parseInt(statNotes.textContent ?? "0", 10);
						statNotes.textContent = String((Number.isFinite(cur) ? cur : 0) + 1);
					}
				} else if (msg.type === "cheer") {
					triggerCakeyJoy("Someone cheered Cakey! 🎉");
				}
			} catch {
				// ignore malformed message
			}
		});

		socket.addEventListener("close", () => {
			if (wsStatusText) wsStatusText.textContent = "Reconnecting…";
			window.setTimeout(connectWs, 2500);
		});
	};
	connectWs();

	noteForm?.addEventListener("submit", (ev) => {
		ev.preventDefault();
		const message = noteMessage?.value.trim() ?? "";
		const author = noteAuthor?.value.trim() || "Anon Baker";
		if (!message || !ws || ws.readyState !== WebSocket.OPEN) return;
		ws.send(JSON.stringify({ type: "note", author, message, color: selectedColor }));
		if (noteMessage) noteMessage.value = "";
	});

	cheerBtn?.addEventListener("click", () => {
		if (ws && ws.readyState === WebSocket.OPEN) {
			ws.send(JSON.stringify({ type: "cheer" }));
		} else {
			triggerCakeyJoy("Yay! 🎉");
		}
	});

	// Ask Cakey instant Docs Q&A
	const askForm = document.getElementById("ask-form") as HTMLFormElement | null;
	const askInput = document.getElementById("ask-input") as HTMLInputElement | null;
	const askResults = document.getElementById("ask-results");

	askForm?.addEventListener("submit", async (ev) => {
		ev.preventDefault();
		const query = askInput?.value.trim() ?? "";
		if (!query || !askResults) return;
		askResults.innerHTML = `<div class="note-empty">Searching docs…</div>`;
		try {
			const res = await fetch("/v1/rpc/site.askDocs", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ query, limit: 4 }),
			});
			if (!res.ok) throw new Error("Search failed");
			const data = (await res.json()) as {
				result?: {
					results: Array<{
						slug: string;
						title: string;
						section: string;
						snippet: string;
						url: string;
					}>;
				};
			};
			const items = data.result?.results ?? [];
			if (items.length === 0) {
				askResults.innerHTML = `<div class="note-empty">No matching guides for “${escapeHtml(query)}”.</div>`;
				return;
			}
			askResults.innerHTML = items
				.map(
					(r) => `
					<a class="ask-card" href="${escapeHtml(r.url)}">
						<div class="ask-card-title">${escapeHtml(r.title)}</div>
						<div class="ask-card-meta">${escapeHtml(r.section)}</div>
						<div class="ask-card-snippet">${escapeHtml(r.snippet)}</div>
					</a>`,
				)
				.join("");
		} catch {
			askResults.innerHTML = `<div class="note-empty">Could not reach docs Q&amp;A right now.</div>`;
		}
	});

	// Cloud Waitlist form with Idempotency-Key
	const waitlistForm = document.getElementById("waitlist-form") as HTMLFormElement | null;
	const waitlistEmail = document.getElementById("waitlist-email") as HTMLInputElement | null;
	const waitlistStatus = document.getElementById("waitlist-status");

	waitlistForm?.addEventListener("submit", async (ev) => {
		ev.preventDefault();
		const email = waitlistEmail?.value.trim() ?? "";
		if (!email || !waitlistStatus) return;
		waitlistStatus.classList.remove("error");
		waitlistStatus.textContent = "Reserving your spot…";
		try {
			const res = await fetch("/v1/rpc/site.joinWaitlist", {
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					"Idempotency-Key": crypto.randomUUID(),
				},
				body: JSON.stringify({ email, source: "landing" }),
			});
			const data = (await res.json()) as {
				ok?: boolean;
				error?: string;
				result?: { joined: boolean; alreadyJoined: boolean; total: number };
			};
			if (!res.ok || !data.result) {
				waitlistStatus.classList.add("error");
				waitlistStatus.textContent = data.error ?? "Please enter a valid email address.";
				return;
			}
			if (data.result.alreadyJoined) {
				waitlistStatus.textContent = `You're already on the list! (${data.result.total} bakers waiting)`;
			} else {
				waitlistStatus.textContent = `Welcome aboard! You're #${data.result.total} on the Cakebase Cloud waitlist. ✨`;
				if (waitlistEmail) waitlistEmail.value = "";
			}
			if (statWaitlist) statWaitlist.textContent = String(data.result.total);
		} catch {
			waitlistStatus.classList.add("error");
			waitlistStatus.textContent = "Network error — please try again.";
		}
	});
}

init();
