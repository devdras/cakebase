const THEME_KEY = "cakebase-theme";

const INSTALL_COMMANDS: Record<string, string> = {
	cli: "cakebase dev",
	library: "bun add @cakebase/core",
};

const QUICKSTART_STEPS: Record<string, string> = {
	schema: `# collections/todos.toml
name = "todos"

[[fields]]
name = "title"
type = "text"
required = true

[[fields]]
name = "done"
type = "boolean"
defaultValue = false

[rls]
read = "owner_id == auth.userId"
write = "owner_id == auth.userId"`,
	run: `# Start Cakebase locally (zero Docker, 3-file WAL SQLite)
$ cakebase dev --port=8080 --data-dir=./.cakebase

# Admin UI:  http://127.0.0.1:8080/_admin
# REST API:  http://127.0.0.1:8080/v1/collections/todos
# Realtime:  ws://127.0.0.1:8080/ws`,
	connect: `// lib/cakebase.ts (Next.js Server Components & Actions)
import { createServerClient } from "@cakebase/sdk/server";

export const cakebase = createServerClient({
	baseUrl: process.env.CAKEBASE_URL!,
	proxySecret: process.env.CAKEBASE_PROXY_SECRET,
});

// proxy.ts (Next.js 16 proxy adapter)
import { createNextProxy } from "@cakebase/sdk/proxy";

export const proxy = createNextProxy({
	targetUrl: process.env.CAKEBASE_URL!,
	pathPrefix: "/api/cakebase",
	proxySecret: process.env.CAKEBASE_PROXY_SECRET,
});`,
};

const TOAST_MESSAGES = [
	"Baked fresh with Bun 1.5! ✨",
	"Zero Docker, 100% frosting!",
	"66 MB single binary!",
	"Instant CoW branches!",
	"Runs great on a $5 VPS!",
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
	const colors = ["#ff7ac6", "#ffd60a", "#5eead4", "#6fc3ff", "#ff9f5a", "#ffc2e6"];
	for (let i = 0; i < count; i++) {
		const piece = document.createElement("span");
		piece.className = "confetti-piece";
		const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4;
		const dist = 56 + Math.random() * 100;
		const dx = Math.cos(angle) * dist;
		const dy = Math.sin(angle) * dist - 36;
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

	// Clickable cupcake bounce + confetti + toast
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
			toastTimer = window.setTimeout(() => cakeyToast.classList.remove("visible"), 2400);
		}
	};
	cakeyBtn?.addEventListener("click", () => triggerCakeyJoy());

	// 2-tab install command bar
	const installCmdEl = document.getElementById("install-cmd");
	const installCopyBtn = document.getElementById("install-copy") as HTMLButtonElement | null;
	let activeInstallKey = "cli";
	for (const tab of document.querySelectorAll<HTMLButtonElement>(".install-tab")) {
		tab.addEventListener("click", () => {
			const key = tab.dataset.install ?? "cli";
			activeInstallKey = key;
			for (const t of document.querySelectorAll<HTMLButtonElement>(".install-tab")) {
				const selected = t === tab;
				t.classList.toggle("active", selected);
				t.setAttribute("aria-selected", String(selected));
			}
			if (installCmdEl) {
				installCmdEl.textContent = INSTALL_COMMANDS[key] ?? INSTALL_COMMANDS.cli;
			}
		});
	}
	installCopyBtn?.addEventListener("click", () => {
		void copyText(INSTALL_COMMANDS[activeInstallKey] ?? INSTALL_COMMANDS.cli, installCopyBtn);
	});

	// 3-tab Quickstart code preview
	const stepCode = document.getElementById("step-code");
	const stepCopyBtn = document.getElementById("step-copy") as HTMLButtonElement | null;
	let activeStepKey = "schema";

	const renderStep = (key: string) => {
		activeStepKey = key;
		const code = QUICKSTART_STEPS[key] ?? QUICKSTART_STEPS.schema;
		if (stepCode) stepCode.innerHTML = highlightCode(code);
	};
	renderStep("schema");

	for (const tab of document.querySelectorAll<HTMLButtonElement>(".code-tab")) {
		tab.addEventListener("click", () => {
			const key = tab.dataset.step ?? "schema";
			for (const t of document.querySelectorAll<HTMLButtonElement>(".code-tab")) {
				const selected = t === tab;
				t.classList.toggle("active", selected);
				t.setAttribute("aria-selected", String(selected));
			}
			renderStep(key);
		});
	}
	stepCopyBtn?.addEventListener("click", () => {
		void copyText(QUICKSTART_STEPS[activeStepKey] ?? QUICKSTART_STEPS.schema, stepCopyBtn);
	});

	// Live WebSocket Note Board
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
			notesBoard.innerHTML = `<div class="note-empty">No notes yet. Say hello!</div>`;
			return;
		}
		notesBoard.innerHTML = notes
			.slice(0, 16)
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
					notes?: SandboxNote[];
					note?: SandboxNote;
				};
				if (msg.type === "init") {
					notes.length = 0;
					if (Array.isArray(msg.notes)) notes.push(...msg.notes);
					renderNotes();
				} else if (msg.type === "note" && msg.note) {
					notes.unshift(msg.note);
					renderNotes();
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

	// Ask the Docs search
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
			askResults.innerHTML = `<div class="note-empty">Could not reach docs search right now.</div>`;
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
				waitlistStatus.textContent = `You're already on the list! (${data.result.total} waiting)`;
			} else {
				waitlistStatus.textContent = `You're in! #${data.result.total} on the Cakebase Cloud waitlist. ✨`;
				if (waitlistEmail) waitlistEmail.value = "";
			}
		} catch {
			waitlistStatus.classList.add("error");
			waitlistStatus.textContent = "Network error — please try again.";
		}
	});
}

init();
