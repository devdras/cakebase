import { afterEach, describe, expect, it } from "bun:test";
import { createHmac } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { signRenderUrl } from "@cakebase/storage";
import { createSaasStarter, type SaasStarterInstance } from "../src/app.ts";

// 1x1 valid RGBA PNG
const TINY_PNG = new Uint8Array([
	0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
	0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
	0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
	0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
	0x42, 0x60, 0x82,
]);

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function base32Decode(input: string): Buffer {
	const clean = input.replace(/=+$/g, "").replace(/\s+/g, "").toUpperCase();
	let bits = 0;
	let value = 0;
	const bytes: number[] = [];
	for (const ch of clean) {
		const idx = BASE32_ALPHABET.indexOf(ch);
		if (idx < 0) continue;
		value = (value << 5) | idx;
		bits += 5;
		if (bits >= 8) {
			bytes.push((value >>> (bits - 8)) & 0xff);
			bits -= 8;
		}
	}
	return Buffer.from(bytes);
}

function generateTotp(secretBase32: string, stepSeconds = 30): string {
	const counter = Math.floor(Date.now() / 1000 / stepSeconds);
	const counterBuf = Buffer.alloc(8);
	counterBuf.writeBigUInt64BE(BigInt(counter), 0);
	const key = base32Decode(secretBase32);
	const hmac = createHmac("sha1", key).update(counterBuf).digest();
	const offset = hmac[hmac.length - 1]! & 0x0f;
	const code =
		((hmac[offset]! & 0x7f) << 24) |
		((hmac[offset + 1]! & 0xff) << 16) |
		((hmac[offset + 2]! & 0xff) << 8) |
		(hmac[offset + 3]! & 0xff);
	return String(code % 1_000_000).padStart(6, "0");
}

function startMockClamd() {
	return Bun.listen<{ buf: Buffer }>({
		hostname: "127.0.0.1",
		port: 0,
		socket: {
			open(socket) {
				socket.data = { buf: Buffer.alloc(0) };
			},
			data(socket, data) {
				const incoming = Buffer.from(data);
				socket.data.buf = Buffer.concat([socket.data.buf, incoming]);
				const raw = socket.data.buf;
				if (raw.length >= 4 && raw.subarray(raw.length - 4).equals(Buffer.from([0, 0, 0, 0]))) {
					socket.write("stream: OK\0");
					socket.end();
				}
			},
		},
	});
}

async function waitFor<T>(
	fn: () => Promise<T | null | undefined>,
	timeoutMs = 5000,
	intervalMs = 25,
): Promise<T> {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		const res = await fn();
		if (res !== null && res !== undefined) return res;
		await Bun.sleep(intervalMs);
	}
	throw new Error(`waitFor timed out after ${timeoutMs}ms`);
}

describe("supabase-saas-starter E2E", () => {
	let tmpDir = "";
	let starter: SaasStarterInstance | null = null;
	let mockClamd: ReturnType<typeof startMockClamd> | null = null;

	afterEach(async () => {
		mockClamd?.stop(true);
		mockClamd = null;
		if (starter) {
			await starter.stop();
			starter = null;
		}
		if (tmpDir) {
			rmSync(tmpDir, { recursive: true, force: true });
			tmpDir = "";
		}
	});

	it("runs Auth+TOTP+Refresh+APIKey, durable trial->paid workflow, avatar ClamAV+WebP, AI cap, 5xx rollback, and onboarding tour", async () => {
		tmpDir = mkdtempSync(join(tmpdir(), "cakebase-saas-test-"));
		mockClamd = startMockClamd();

		let aiFetchCalls = 0;
		const aiFetchImpl = async (): Promise<Response> => {
			aiFetchCalls += 1;
			return Response.json({
				model: "gpt-4o-mini",
				choices: [{ message: { content: "MRR grew 24% MoM." } }],
				usage: { prompt_tokens: 15, completion_tokens: 10, total_tokens: 25 },
			});
		};

		starter = await createSaasStarter({
			dataDir: tmpDir,
			port: 0,
			jwtSecret: "saas-test-signing-secret-123456",
			trialMs: 60,
			waitTimeoutMs: 5000,
			clamAv: {
				host: "127.0.0.1",
				port: mockClamd.port,
			},
			aiFetchImpl,
			aiMaxTokens: 20,
		});

		const addr = await starter.start();
		const api = (path: string, init: RequestInit = {}) => fetch(`${addr.url}${path}`, init);

		// Dashboard HTML loads cleanly without external CDNs
		const dashRes = await api("/");
		expect(dashRes.status).toBe(200);
		const dashHtml = await dashRes.text();
		expect(dashHtml).toContain("Cakebase SaaS Starter");
		expect(dashHtml).not.toContain("https://");

		// 1. Auth Argon2id register + TOTP setup/confirm + login with TOTP
		const regRes = await api("/v1/auth/register", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ email: "founder@saas.test", password: "StrongPassword123!" }),
		});
		expect(regRes.status).toBe(201);
		const regData = (await regRes.json()) as {
			accessToken: string;
			refreshToken: string;
			user: { id: string; email: string };
		};
		const userId = regData.user.id;

		const totpSetupRes = await api("/v1/auth/totp/setup", {
			method: "POST",
			headers: { authorization: `Bearer ${regData.accessToken}` },
		});
		expect(totpSetupRes.status).toBe(200);
		const totpSetup = (await totpSetupRes.json()) as { secret: string };
		const code = generateTotp(totpSetup.secret);

		const totpConfirmRes = await api("/v1/auth/totp/confirm", {
			method: "POST",
			headers: {
				"content-type": "application/json",
				authorization: `Bearer ${regData.accessToken}`,
			},
			body: JSON.stringify({ code }),
		});
		expect(totpConfirmRes.status).toBe(200);

		const loginWithTotpRes = await api("/v1/auth/login", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				email: "founder@saas.test",
				password: "StrongPassword123!",
				totpCode: code,
			}),
		});
		expect(loginWithTotpRes.status).toBe(200);
		const loginData = (await loginWithTotpRes.json()) as {
			accessToken: string;
			refreshToken: string;
		};

		// Rotating refresh token + reuse detection revokes token family
		const refresh1Res = await api("/v1/auth/refresh", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ refreshToken: loginData.refreshToken }),
		});
		expect(refresh1Res.status).toBe(200);
		const refresh1 = (await refresh1Res.json()) as { refreshToken: string };

		// Reusing the already-rotated token fails AND revokes the new token
		const reuseRes = await api("/v1/auth/refresh", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ refreshToken: loginData.refreshToken }),
		});
		expect(reuseRes.status).toBe(401);

		const afterRevokeRes = await api("/v1/auth/refresh", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ refreshToken: refresh1.refreshToken }),
		});
		expect(afterRevokeRes.status).toBe(401);

		// S2S API key creation & auth
		const apiKeyRes = await api("/v1/auth/api-keys", {
			method: "POST",
			headers: {
				"content-type": "application/json",
				authorization: `Bearer ${loginData.accessToken}`,
			},
			body: JSON.stringify({ name: "billing-worker", scopes: ["subscriptions:write"] }),
		});
		expect(apiKeyRes.status).toBe(201);
		const apiKeyBody = (await apiKeyRes.json()) as { key?: string; apiKey?: string };
		const s2sKey = apiKeyBody.key ?? apiKeyBody.apiKey;
		expect(typeof s2sKey).toBe("string");

		const meWithKeyRes = await api("/v1/auth/me", {
			headers: { "x-api-key": s2sKey! },
		});
		expect(meWithKeyRes.status).toBe(200);

		// 2. Durable subscriptionLifecycle workflow: provision_trial -> sleep -> waitForEvent
		const triggerRes = await api("/v1/workflows/subscriptionLifecycle/trigger", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ userId, plan: "pro" }),
		});
		expect(triggerRes.status).toBe(202);
		const { run } = (await triggerRes.json()) as { run: { id: string } };

		// Wait until workflow enters waiting (after provision_trial and trial_window sleep)
		await waitFor(async () => {
			const r = await starter!.cakebase.workflows.getRun(run.id);
			return r?.status === "waiting" ? r : null;
		});
		expect(starter.getProvisionCount(userId)).toBe(1);

		// Forward Stripe invoice paid via explicit RPC
		const webhookRes = await api("/v1/rpc/completeCheckoutWebhook", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ userId, invoiceId: "in_live_001", plan: "enterprise" }),
		});
		expect(webhookRes.status).toBe(200);
		const webhookJson = (await webhookRes.json()) as {
			ok: boolean;
			result: { ok: boolean; event: string; resumed: number };
		};
		expect(webhookJson.ok).toBe(true);
		expect(webhookJson.result.resumed).toBeGreaterThanOrEqual(1);

		const completedRun = await waitFor(async () => {
			const r = await starter!.cakebase.workflows.getRun(run.id);
			return r?.status === "completed" ? r : null;
		});
		expect(completedRun.status).toBe("completed");
		expect((completedRun.output as { status?: string } | null)?.status).toBe("active");
		expect(starter.getProvisionCount(userId)).toBe(1);

		// 3. Avatar PNG upload -> quarantine 423 -> mock TCP clamd -> clean -> Bun.Image WebP resize
		const uploadRes = await api("/v1/storage/upload/avatars/founder.png", {
			method: "POST",
			headers: { "content-type": "image/png" },
			body: TINY_PNG,
		});
		expect(uploadRes.status).toBe(201);

		const quarantinedRes = await api("/v1/storage/objects/avatars/founder.png");
		expect(quarantinedRes.status).toBe(423);

		const scanRes = await api("/v1/storage/scan/avatars/founder.png", { method: "POST" });
		expect(scanRes.status).toBe(200);
		const scanJson = (await scanRes.json()) as {
			meta: { scanStatus: string };
			scan: { status: string };
		};
		expect(scanJson.meta.scanStatus).toBe("clean");
		expect(scanJson.scan.status).toBe("clean");

		const exp = Math.floor(Date.now() / 1000) + 300;
		const sig = signRenderUrl(
			{ bucket: "avatars", path: "founder.png", width: 64, format: "webp", exp },
			"saas-test-signing-secret-123456",
		);
		const webpRes = await api(
			`/v1/storage/render/avatars/founder.png?w=64&fmt=webp&exp=${exp}&sig=${encodeURIComponent(sig)}`,
		);
		expect(webpRes.status).toBe(200);
		expect(webpRes.headers.get("content-type")).toContain("image/webp");
		const webpBytes = new Uint8Array(await webpRes.arrayBuffer());
		expect(new TextDecoder().decode(webpBytes.subarray(0, 4))).toBe("RIFF");

		// 4. AI Gateway hard budget cap (429 before upstream fetch!)
		const ai1 = await api("/v1/ai/complete", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ prompt: "copilot", variables: { question: "How is MRR?" } }),
		});
		expect(ai1.status).toBe(200);
		expect(aiFetchCalls).toBe(1);

		const ai2 = await api("/v1/ai/complete", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ prompt: "copilot", variables: { question: "Another query?" } }),
		});
		expect(ai2.status).toBe(429);
		expect(aiFetchCalls).toBe(1); // Never reached upstream fetch!

		// 5. 5xx OTLP spike alert auto-rolling back `ai_assistant` flag to false
		const flagBefore = await api("/ofrep/v1/evaluate/flags/ai_assistant", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ context: {} }),
		});
		expect(flagBefore.status).toBe(200);
		expect(((await flagBefore.json()) as { value: boolean }).value).toBe(true);

		const nowNs = String(BigInt(Date.now()) * 1_000_000n);
		const otlpPayload = {
			resourceLogs: [
				{
					scopeLogs: [
						{
							logRecords: [1, 2, 3].map((i) => ({
								timeUnixNano: nowNs,
								severityText: "ERROR",
								body: { stringValue: `Upstream failure #${i}` },
								attributes: [{ key: "http.status_code", value: { intValue: 502 } }],
							})),
						},
					],
				},
			],
		};
		const otlpRes = await api("/v1/otlp/logs", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(otlpPayload),
		});
		expect(otlpRes.status).toBe(200);

		const flagAfter = await api("/ofrep/v1/evaluate/flags/ai_assistant", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ context: {} }),
		});
		expect(flagAfter.status).toBe(200);
		expect(((await flagAfter.json()) as { value: boolean }).value).toBe(false);

		// 6. Active onboarding tour returned via /v1/tours/active
		const tourRes = await api(`/v1/tours/active?userId=${encodeURIComponent(userId)}`);
		expect(tourRes.status).toBe(200);
		const tourJson = (await tourRes.json()) as { tours: Array<{ id: string; name: string }> };
		expect(tourJson.tours.some((t) => t.id === "welcome-saas")).toBe(true);
	});
});
