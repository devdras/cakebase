import { afterEach, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CakebaseInstance } from "@cakebase/core";
import { createSlackBackend, type SlackWsMessage } from "../src/backend.ts";
import { createSlackBff, type SlackBffInstance } from "../src/bff.ts";

const PROXY_SECRET = "test-slack-proxy-secret-12345";

function waitForEvent(
	ws: WebSocket,
	predicate: (msg: SlackWsMessage) => boolean,
	timeoutMs = 3000,
): Promise<SlackWsMessage> {
	return new Promise((resolve, reject) => {
		const timer = setTimeout(() => {
			ws.removeEventListener("message", onMessage);
			reject(new Error(`Timed out waiting for WebSocket event after ${timeoutMs}ms`));
		}, timeoutMs);

		const onMessage = (ev: MessageEvent) => {
			try {
				const data = JSON.parse(String(ev.data)) as SlackWsMessage;
				if (predicate(data)) {
					clearTimeout(timer);
					ws.removeEventListener("message", onMessage);
					resolve(data);
				}
			} catch {
				// ignore malformed frame
			}
		};

		ws.addEventListener("message", onMessage);
	});
}

function waitForOpen(ws: WebSocket, timeoutMs = 3000): Promise<void> {
	if (ws.readyState === WebSocket.OPEN) return Promise.resolve();
	return new Promise((resolve, reject) => {
		const timer = setTimeout(() => reject(new Error("WebSocket open timed out")), timeoutMs);
		ws.addEventListener("open", () => {
			clearTimeout(timer);
			resolve();
		});
		ws.addEventListener("error", () => {
			clearTimeout(timer);
			reject(new Error("WebSocket failed to open"));
		});
	});
}

describe("supabase-slack-clone E2E", () => {
	let tmpDir = "";
	let backend: CakebaseInstance | null = null;
	let bff: SlackBffInstance | null = null;

	afterEach(async () => {
		bff?.stop();
		bff = null;
		if (backend) {
			await backend.stop();
			backend = null;
		}
		if (tmpDir) {
			rmSync(tmpDir, { recursive: true, force: true });
			tmpDir = "";
		}
	});

	it("enforces proxy_only, org AST RLS, Idempotency-Key dedupe, and live WebSocket chat/typing", async () => {
		tmpDir = mkdtempSync(join(tmpdir(), "cakebase-slack-test-"));
		backend = await createSlackBackend({
			dataDir: tmpDir,
			port: 0,
			proxySecret: PROXY_SECRET,
			accessMode: "proxy_only",
			allowedOrigins: ["*"],
		});
		const backendAddr = await backend.start();
		bff = createSlackBff({
			backendUrl: backendAddr.url,
			proxySecret: PROXY_SECRET,
			port: 0,
		});

		const bffApi = (path: string, init: RequestInit = {}) =>
			fetch(`${bff!.url}/api/cakebase${path}`, init);

		// 1. Direct unproxied request to backend returns 403
		const directRes = await fetch(`${backendAddr.url}/v1/collections/messages`);
		expect(directRes.status).toBe(403);

		// BFF serves dark chat SPA without exposing proxy secret
		const htmlRes = await fetch(`${bff.url}/`);
		expect(htmlRes.status).toBe(200);
		const html = await htmlRes.text();
		expect(html).toContain("Cakebase Slack");
		expect(html).not.toContain(PROXY_SECRET);

		// 2. Register 2 users in org A and 1 outsider in org B via BFF proxy
		const regAlice = await bffApi("/v1/auth/register", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ email: "alice@org-a.test", password: "Password123!" }),
		});
		expect(regAlice.status).toBe(201);
		const aliceAuth = (await regAlice.json()) as {
			accessToken: string;
			refreshToken: string;
			user: { id: string; email: string };
		};

		const regBob = await bffApi("/v1/auth/register", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ email: "bob@org-a.test", password: "Password123!" }),
		});
		expect(regBob.status).toBe(201);
		const bobAuth = (await regBob.json()) as {
			accessToken: string;
			refreshToken: string;
			user: { id: string; email: string };
		};

		const regEve = await bffApi("/v1/auth/register", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ email: "eve@org-b.test", password: "Password123!" }),
		});
		expect(regEve.status).toBe(201);
		const eveAuth = (await regEve.json()) as {
			accessToken: string;
			refreshToken: string;
			user: { id: string; email: string };
		};

		// Alice creates Org A and adds Bob
		const orgARes = await bffApi("/v1/auth/orgs", {
			method: "POST",
			headers: {
				"content-type": "application/json",
				authorization: `Bearer ${aliceAuth.accessToken}`,
			},
			body: JSON.stringify({ name: "Org A" }),
		});
		expect(orgARes.status).toBe(201);
		const orgA = ((await orgARes.json()) as { org: { id: string; name: string } }).org;

		const addBobRes = await bffApi(`/v1/auth/orgs/${orgA.id}/members`, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				authorization: `Bearer ${aliceAuth.accessToken}`,
			},
			body: JSON.stringify({ userId: bobAuth.user.id, role: "member" }),
		});
		expect(addBobRes.status).toBe(201);

		// Eve creates Org B
		const orgBRes = await bffApi("/v1/auth/orgs", {
			method: "POST",
			headers: {
				"content-type": "application/json",
				authorization: `Bearer ${eveAuth.accessToken}`,
			},
			body: JSON.stringify({ name: "Org B" }),
		});
		expect(orgBRes.status).toBe(201);

		// Refresh Alice, Bob, and Eve tokens so orgIds claims reflect memberships
		const refreshToken = async (rt: string) => {
			const res = await bffApi("/v1/auth/refresh", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ refreshToken: rt }),
			});
			expect(res.status).toBe(200);
			return ((await res.json()) as { accessToken: string }).accessToken;
		};

		const aliceToken = await refreshToken(aliceAuth.refreshToken);
		const bobToken = await refreshToken(bobAuth.refreshToken);
		const eveToken = await refreshToken(eveAuth.refreshToken);

		// 3. Idempotency-Key prevents duplicate message creation on retry
		const idemKey = "slack-msg-idem-001";
		const msgPayload = {
			channel_id: "general",
			org_id: orgA.id,
			author_id: aliceAuth.user.id,
			author_email: aliceAuth.user.email,
			body: "Welcome to Org A!",
		};

		const post1 = await bffApi("/v1/collections/messages", {
			method: "POST",
			headers: {
				"content-type": "application/json",
				authorization: `Bearer ${aliceToken}`,
				"idempotency-key": idemKey,
			},
			body: JSON.stringify(msgPayload),
		});
		expect(post1.status).toBe(201);
		const created1 = ((await post1.json()) as { data: { id: string } }).data;

		const post2 = await bffApi("/v1/collections/messages", {
			method: "POST",
			headers: {
				"content-type": "application/json",
				authorization: `Bearer ${aliceToken}`,
				"idempotency-key": idemKey,
			},
			body: JSON.stringify(msgPayload),
		});
		expect(post2.status).toBe(201);
		const created2 = ((await post2.json()) as { data: { id: string } }).data;
		expect(created2.id).toBe(created1.id);

		// Org A member Bob CAN read the message
		const bobListRes = await bffApi("/v1/collections/messages", {
			headers: { authorization: `Bearer ${bobToken}` },
		});
		expect(bobListRes.status).toBe(200);
		const bobList = (await bobListRes.json()) as { data: Array<{ id: string; body: string }> };
		expect(bobList.data.length).toBe(1);
		expect(bobList.data[0]?.body).toBe("Welcome to Org A!");

		// Org B outsider Eve CANNOT read Org A message by list or by ID
		const eveListRes = await bffApi("/v1/collections/messages", {
			headers: { authorization: `Bearer ${eveToken}` },
		});
		expect(eveListRes.status).toBe(200);
		const eveList = (await eveListRes.json()) as { data: Array<{ id: string }> };
		expect(eveList.data.length).toBe(0);

		const eveGetRes = await bffApi(`/v1/collections/messages/${created1.id}`, {
			headers: { authorization: `Bearer ${eveToken}` },
		});
		expect(eveGetRes.status).toBe(403);

		// Org B outsider Eve CANNOT write a message into Org A
		const eveWriteRes = await bffApi("/v1/collections/messages", {
			method: "POST",
			headers: {
				"content-type": "application/json",
				authorization: `Bearer ${eveToken}`,
			},
			body: JSON.stringify({
				channel_id: "general",
				org_id: orgA.id,
				author_id: eveAuth.user.id,
				author_email: eveAuth.user.email,
				body: "Injected message",
			}),
		});
		expect(eveWriteRes.status).toBe(403);

		// 4. Two real WebSocket clients on /ws/chat/general exchange chat & typing events
		const wsUrl = backendAddr.url.replace(/^http/i, "ws");
		const wsAlice = new WebSocket(
			`${wsUrl}/ws/chat/general?email=alice@org-a.test&userId=${aliceAuth.user.id}`,
		);
		const wsBob = new WebSocket(
			`${wsUrl}/ws/chat/general?email=bob@org-a.test&userId=${bobAuth.user.id}`,
		);

		try {
			await Promise.all([waitForOpen(wsAlice), waitForOpen(wsBob)]);

			const bobTypingPromise = waitForEvent(
				wsBob,
				(m) => m.type === "typing" && m.authorEmail === "alice@org-a.test" && m.typing === true,
			);
			wsAlice.send(JSON.stringify({ type: "typing", typing: true }));
			const typingEv = await bobTypingPromise;
			expect(typingEv.channelId).toBe("general");
			expect(typingEv.typing).toBe(true);

			const bobChatPromise = waitForEvent(
				wsBob,
				(m) => m.type === "chat" && m.body === "Hello from native Bun WS!",
			);
			wsAlice.send(JSON.stringify({ type: "chat", body: "Hello from native Bun WS!" }));
			const chatEv = await bobChatPromise;
			expect(chatEv.authorEmail).toBe("alice@org-a.test");
			expect(chatEv.channelId).toBe("general");
		} finally {
			wsAlice.close();
			wsBob.close();
		}
	});
});
