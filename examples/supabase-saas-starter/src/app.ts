import {
	type CakebaseInstance,
	type CollectionSchema,
	createCakebase,
	defineRpc,
	defineWorkflow,
	insertRecord,
	listRecords,
	updateRecord,
} from "@cakebase/core";
import type { ClamAvScanOptions } from "@cakebase/storage";
import { z } from "zod";

export interface SaasStarterOptions {
	dataDir?: string;
	port?: number;
	hostname?: string;
	masterKey?: string;
	jwtSecret?: string;
	trialMs?: number;
	waitTimeoutMs?: number;
	clamAv?: ClamAvScanOptions;
	aiFetchImpl?: (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
	aiMaxTokens?: number;
	aiProviders?: Array<"openai" | "claude" | "gemini" | "local">;
}

export interface SaasStarterInstance {
	cakebase: CakebaseInstance;
	getProvisionCount(userId?: string): number;
	start(): ReturnType<CakebaseInstance["start"]>;
	stop(timeoutMs?: number): ReturnType<CakebaseInstance["stop"]>;
	fetch(req: Request): Promise<Response>;
}

export const SUBSCRIPTION_RLS = "row.user_id == auth.userId || hasRole('admin')";

export const SAAS_COLLECTIONS: CollectionSchema[] = [
	{
		name: "subscriptions",
		fields: [
			{ name: "user_id", type: "text", required: true },
			{ name: "plan", type: "text", required: true },
			{ name: "status", type: "text", required: true },
			{ name: "trial_ends_at", type: "text" },
			{ name: "invoice_id", type: "text" },
		],
		indexes: [{ name: "idx_subscriptions_user_id", fields: ["user_id"] }],
		rls: {
			read: SUBSCRIPTION_RLS,
			write: SUBSCRIPTION_RLS,
			delete: SUBSCRIPTION_RLS,
		},
	},
];

function renderSaasDashboardHtml(): string {
	return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Cakebase SaaS Starter</title>
  <style>
    :root {
      --bg: #0f1117;
      --card: #171b24;
      --border: #262d3b;
      --text: #e6edf3;
      --muted: #8b949e;
      --accent: #58a6ff;
      --green: #3fb950;
      --amber: #d29922;
      --red: #f85149;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: var(--bg);
      color: var(--text);
      padding: 28px;
      line-height: 1.5;
    }
    header {
      max-width: 1100px;
      margin: 0 auto 24px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      border-bottom: 1px solid var(--border);
      padding-bottom: 16px;
    }
    .grid {
      max-width: 1100px;
      margin: 0 auto;
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(320px, 1fr));
      gap: 16px;
    }
    .card {
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 18px;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    h1 { margin: 0; font-size: 20px; }
    h2 { margin: 0; font-size: 15px; }
    p { margin: 0; font-size: 13px; color: var(--muted); }
    .badge {
      display: inline-block;
      font-size: 11px;
      font-weight: 600;
      padding: 3px 9px;
      border-radius: 999px;
      border: 1px solid var(--border);
      background: #1f2633;
      margin-right: 6px;
    }
    .badge.on { color: var(--green); border-color: #2b4c35; background: #192b20; }
    .badge.off { color: var(--amber); border-color: #4d3a19; background: #292214; }
    input, textarea, button {
      font: inherit;
      border-radius: 8px;
      border: 1px solid var(--border);
      background: var(--bg);
      color: var(--text);
      padding: 9px 11px;
      font-size: 13px;
    }
    button {
      background: var(--accent);
      color: #0d1117;
      border: none;
      font-weight: 600;
      cursor: pointer;
    }
    pre {
      background: var(--bg);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 10px;
      font-size: 12px;
      overflow-x: auto;
      margin: 0;
      color: #b7c4d6;
    }
    img#avatarPreview {
      width: 72px;
      height: 72px;
      border-radius: 50%;
      border: 1px solid var(--border);
      object-fit: cover;
      background: var(--bg);
    }
  </style>
</head>
<body>
  <header>
    <div>
      <h1>Cakebase SaaS Starter</h1>
      <p>Single-binary replacement for Supabase + Stripe Edge Functions + Next.js SaaS Starter</p>
    </div>
    <div id="flagsHeader"></div>
  </header>

  <div class="grid">
    <section class="card">
      <h2>1. Auth &amp; TOTP MFA</h2>
      <p>Argon2id password hashing, rotating refresh tokens, TOTP MFA, and S2S API keys.</p>
      <input id="email" type="email" value="founder@acme.dev" placeholder="Email" />
      <input id="password" type="password" value="StrongPass123!" placeholder="Password" />
      <div style="display:flex;gap:8px;">
        <button id="registerBtn" type="button">Register</button>
        <button id="loginBtn" type="button">Login</button>
      </div>
      <pre id="authOut">Signed out</pre>
    </section>

    <section class="card">
      <h2>2. Subscription Lifecycle</h2>
      <p>Durable workflow: <code>provision_trial</code> &rarr; <code>step.sleep</code> &rarr; <code>waitForEvent("stripe/invoice.paid")</code>.</p>
      <div style="display:flex;gap:8px;">
        <button id="startTrialBtn" type="button">Start Trial</button>
        <button id="payBtn" type="button">Simulate Stripe Paid</button>
      </div>
      <pre id="subOut">No active workflow run</pre>
    </section>

    <section class="card">
      <h2>3. AI Copilot Gateway</h2>
      <p>Versioned prompt <code>"copilot"</code> with hard per-tenant token budget cap (429 before upstream fetch).</p>
      <textarea id="aiPrompt" rows="2" placeholder="Ask the SaaS copilot...">Summarize our MRR growth this quarter.</textarea>
      <button id="aiBtn" type="button">Run Copilot</button>
      <pre id="aiOut">Waiting for prompt...</pre>
    </section>

    <section class="card">
      <h2>4. Avatar Upload &amp; WebP Preview</h2>
      <p>Magic-byte check &rarr; quarantine (423) &rarr; ClamAV scan &rarr; native <code>Bun.Image</code> WebP resize.</p>
      <input id="avatarFile" type="file" accept="image/png,image/jpeg,image/webp" />
      <div style="display:flex;align-items:center;gap:12px;">
        <img id="avatarPreview" alt="Avatar preview" />
        <pre id="avatarOut" style="flex:1;">No avatar uploaded</pre>
      </div>
    </section>

    <section class="card">
      <h2>5. Feature Flags &amp; Alerts</h2>
      <p>OpenFeature OFREP flags with automated 5xx OTLP alert rollback for <code>ai_assistant</code>.</p>
      <div id="flagsPanel"></div>
      <button id="refreshFlagsBtn" type="button">Evaluate Flags</button>
    </section>

    <section class="card">
      <h2>6. Onboarding Tour</h2>
      <p>Active Userlane-style onboarding tour served from <code>/v1/tours/active</code>.</p>
      <pre id="tourOut">Loading...</pre>
    </section>
  </div>

  <script>
    const state = { token: null, userId: null };
    const $ = (id) => document.getElementById(id);

    async function api(path, opts = {}) {
      const headers = Object.assign({}, opts.headers || {});
      if (opts.body && typeof opts.body === "string" && !headers["content-type"]) {
        headers["content-type"] = "application/json";
      }
      if (state.token) headers["authorization"] = "Bearer " + state.token;
      const res = await fetch(path, { ...opts, headers });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || ("HTTP " + res.status));
      return data;
    }

    async function refreshFlags() {
      try {
        const res = await api("/ofrep/v1/evaluate/flags", { method: "POST", body: JSON.stringify({ context: {} }) });
        const html = (res.flags || []).map((f) =>
          '<span class="badge ' + (f.value ? "on" : "off") + '">' + f.key + ": " + String(f.value) + "</span>"
        ).join("");
        $("flagsHeader").innerHTML = html;
        $("flagsPanel").innerHTML = html || "<p>No flags configured</p>";
      } catch (err) {
        $("flagsPanel").textContent = err.message;
      }
    }

    async function refreshTours() {
      try {
        const uid = state.userId || "preview-user";
        const res = await api("/v1/tours/active?userId=" + encodeURIComponent(uid));
        $("tourOut").textContent = JSON.stringify(res.tours || res, null, 2);
      } catch (err) {
        $("tourOut").textContent = err.message;
      }
    }

    async function doAuth(mode) {
      try {
        const data = await api("/v1/auth/" + mode, {
          method: "POST",
          body: JSON.stringify({ email: $("email").value, password: $("password").value }),
        });
        state.token = data.accessToken;
        state.userId = data.user.id;
        $("authOut").textContent = JSON.stringify({ user: data.user, mfaEnabled: data.user.totpEnabled }, null, 2);
        refreshTours();
      } catch (err) {
        $("authOut").textContent = err.message;
      }
    }

    $("registerBtn").onclick = () => doAuth("register");
    $("loginBtn").onclick = () => doAuth("login");
    $("refreshFlagsBtn").onclick = refreshFlags;

    $("startTrialBtn").onclick = async () => {
      try {
        const uid = state.userId || "demo-user";
        const res = await api("/v1/workflows/subscriptionLifecycle/trigger", {
          method: "POST",
          body: JSON.stringify({ userId: uid, plan: "pro" }),
        });
        $("subOut").textContent = JSON.stringify(res, null, 2);
      } catch (err) {
        $("subOut").textContent = err.message;
      }
    };

    $("payBtn").onclick = async () => {
      try {
        const uid = state.userId || "demo-user";
        const res = await api("/v1/rpc/completeCheckoutWebhook", {
          method: "POST",
          body: JSON.stringify({ userId: uid, invoiceId: "in_" + Date.now(), plan: "pro" }),
        });
        $("subOut").textContent = JSON.stringify(res, null, 2);
      } catch (err) {
        $("subOut").textContent = err.message;
      }
    };

    $("aiBtn").onclick = async () => {
      try {
        const res = await api("/v1/ai/complete", {
          method: "POST",
          body: JSON.stringify({ prompt: "copilot", variables: { question: $("aiPrompt").value } }),
        });
        $("aiOut").textContent = res.text || JSON.stringify(res, null, 2);
      } catch (err) {
        $("aiOut").textContent = err.message;
      }
    };

    $("avatarFile").onchange = async (ev) => {
      const file = ev.target.files && ev.target.files[0];
      if (!file) return;
      try {
        const form = new FormData();
        form.append("file", file);
        const path = "avatars/" + encodeURIComponent(state.userId || "demo") + ".png";
        const up = await api("/v1/storage/upload/" + path, { method: "POST", body: form });
        $("avatarOut").textContent = JSON.stringify(up, null, 2);
      } catch (err) {
        $("avatarOut").textContent = err.message;
      }
    };

    refreshFlags();
    refreshTours();
  </script>
</body>
</html>`;
}

export async function createSaasStarter(
	opts: SaasStarterOptions = {},
): Promise<SaasStarterInstance> {
	const masterKey =
		opts.masterKey ??
		process.env.CAKEBASE_MASTER_KEY ??
		"fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210";

	const trialMs = opts.trialMs ?? 60;
	const waitTimeoutMs = opts.waitTimeoutMs ?? 5_000;
	const provisionCounts = new Map<string, number>();

	let cakebase!: CakebaseInstance;

	const subscriptionLifecycle = defineWorkflow<
		{ userId: string; plan?: string },
		{ userId: string; status: "active" | "expired"; invoiceId?: string; provisionCount: number }
	>({
		name: "subscriptionLifecycle",
		description: "Durable trial -> sleep -> waitForEvent(stripe/invoice.paid) lifecycle",
		steps: ["provision_trial", "trial_window", "wait_invoice"],
		run: async (ctx, step) => {
			const userId = ctx.input.userId;
			const plan = ctx.input.plan ?? "pro";

			// 1. Provision trial (memoized so it executes ONCE across replays/suspensions)
			const provisioned = await step.run("provision_trial", async () => {
				const count = (provisionCounts.get(userId) ?? 0) + 1;
				provisionCounts.set(userId, count);

				const conn = await cakebase.branches.getConnection(ctx.branch);
				const existing = await listRecords(conn, "subscriptions", ctx.tenantId);
				const match = existing.find((r) => r.user_id === userId);
				const trialEndsAt = new Date(Date.now() + trialMs).toISOString();

				if (match && typeof match.id === "string") {
					await updateRecord(conn, "subscriptions", ctx.tenantId, match.id, {
						plan,
						status: "trialing",
						trial_ends_at: trialEndsAt,
					});
					return { subscriptionId: match.id, provisionCount: count };
				}

				const created = await insertRecord(conn, "subscriptions", ctx.tenantId, {
					user_id: userId,
					plan,
					status: "trialing",
					trial_ends_at: trialEndsAt,
					invoice_id: null,
				});
				return { subscriptionId: String(created.id), provisionCount: count };
			});

			// 2. Durable sleep for trial window
			await step.sleep("trial_window", trialMs);

			// 3. Wait for Stripe invoice payment event
			const paidEvent = await step.waitForEvent<{
				userId?: string;
				invoiceId?: string;
				plan?: string;
			}>("wait_invoice", {
				event: "stripe/invoice.paid",
				timeoutMs: waitTimeoutMs,
				match: { userId },
			});

			const conn = await cakebase.branches.getConnection(ctx.branch);
			if (paidEvent) {
				await updateRecord(conn, "subscriptions", ctx.tenantId, provisioned.subscriptionId, {
					status: "active",
					plan: paidEvent.plan ?? plan,
					invoice_id: paidEvent.invoiceId ?? "in_unknown",
				});
				return {
					userId,
					status: "active",
					invoiceId: paidEvent.invoiceId ?? "in_unknown",
					provisionCount: provisioned.provisionCount,
				};
			}

			await updateRecord(conn, "subscriptions", ctx.tenantId, provisioned.subscriptionId, {
				status: "expired",
			});
			return {
				userId,
				status: "expired",
				provisionCount: provisioned.provisionCount,
			};
		},
	});

	const completeCheckoutWebhook = defineRpc({
		name: "completeCheckoutWebhook",
		description:
			"Forwards a paid Stripe invoice webhook event to the durable subscription workflow",
		input: z.object({
			userId: z.string().min(1),
			invoiceId: z.string().min(1),
			plan: z.string().default("pro"),
		}),
		output: z.object({
			ok: z.boolean(),
			event: z.string(),
			resumed: z.number(),
		}),
		risk: "write",
		handler: async (input, ctx) => {
			const result = await cakebase.workflows.sendEvent(
				"stripe/invoice.paid",
				{
					userId: input.userId,
					invoiceId: input.invoiceId,
					plan: input.plan,
				},
				{
					branch: ctx.branch,
					tenantId: ctx.tenantId,
				},
			);
			return {
				ok: true,
				event: "stripe/invoice.paid",
				resumed: result.matchedRuns.length,
			};
		},
	});

	const dashboardHtml = renderSaasDashboardHtml();

	cakebase = await createCakebase({
		dataDir: opts.dataDir,
		port: opts.port ?? 8094,
		hostname: opts.hostname ?? "127.0.0.1",
		masterKey,
		jwtSecret: opts.jwtSecret,
		clamAv: opts.clamAv,
		collections: SAAS_COLLECTIONS,
		rpcs: [completeCheckoutWebhook],
		workflows: [subscriptionLifecycle],
		aiGatewayOptions: {
			defaultProviders: opts.aiProviders ?? ["openai"],
			providers: {
				openai: { apiKey: "sk-demo-key", defaultModel: "gpt-4o-mini" },
			},
			fetchImpl: opts.aiFetchImpl,
		},
		extraRoutes: (router) => {
			router.add("GET", "/", () => {
				return new Response(dashboardHtml, {
					status: 200,
					headers: { "content-type": "text/html; charset=utf-8" },
				});
			});
		},
	});

	const mainConn = await cakebase.branches.getConnection("main");

	// Seed OpenFeature flags
	await cakebase.product.setFlag(mainConn, {
		tenantId: "default",
		key: "ai_assistant",
		valueType: "boolean",
		defaultValue: true,
		enabled: true,
		description: "AI Copilot Assistant feature flag (auto-rolled back on 5xx spikes)",
	});
	await cakebase.product.setFlag(mainConn, {
		tenantId: "default",
		key: "pro_analytics",
		valueType: "boolean",
		defaultValue: false,
		enabled: true,
		description: "Pro-tier analytics dashboard",
	});

	// Seed versioned prompt "copilot"
	await cakebase.prompts.savePrompt(mainConn, {
		name: "copilot",
		branch: "main",
		template: "You are the Cakebase SaaS Copilot. Answer concisely: {{question}}",
		variables: ["question"],
		modelHint: "gpt-4o-mini",
	});

	// Optionally configure AI budget cap
	if (typeof opts.aiMaxTokens === "number") {
		await cakebase.aiGateway.setTenantBudget(mainConn, {
			tenantId: "default",
			branch: "main",
			maxTokens: opts.aiMaxTokens,
		});
	}

	// Seed Userlane-style onboarding tour
	await cakebase.product.upsertTour(mainConn, {
		id: "welcome-saas",
		tenantId: "default",
		branch: "main",
		name: "Welcome to Cakebase SaaS",
		active: true,
		steps: [
			{
				id: "step-auth",
				title: "Secure your account",
				body: "Enable TOTP MFA and manage S2S API keys in one place.",
				selector: "#registerBtn",
				placement: "bottom",
			},
			{
				id: "step-trial",
				title: "Activate your Pro trial",
				body: "Start a durable trial->paid subscription workflow backed by Cakebase.",
				selector: "#startTrialBtn",
				placement: "bottom",
			},
		],
	});

	// Seed 5xx alert rule that auto-rolls back `ai_assistant`
	const mainSqlite = await cakebase.branches.getSqliteSet("main");
	if (mainSqlite?.logs) {
		cakebase.alerts.createRule(mainSqlite.logs, {
			branch: "main",
			tenantId: "default",
			name: "Auto-rollback ai_assistant on 5xx spike",
			kind: "stream",
			enabled: true,
			condition: {
				statusMin: 500,
				thresholdCount: 3,
				windowMs: 60_000,
			},
			action: {
				type: "rollback_flag",
				flagKey: "ai_assistant",
			},
			cooldownMs: 0,
		});
	}

	return {
		cakebase,
		getProvisionCount: (userId?: string) => {
			if (userId) return provisionCounts.get(userId) ?? 0;
			let total = 0;
			for (const count of provisionCounts.values()) total += count;
			return total;
		},
		start: async () => {
			cakebase.workflows.start(20);
			return cakebase.start();
		},
		stop: (timeoutMs) => cakebase.stop(timeoutMs),
		fetch: (req) => cakebase.fetch(req),
	};
}
