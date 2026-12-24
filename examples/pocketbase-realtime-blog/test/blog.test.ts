import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMockClamdServer, signRenderUrl } from "@cakebase/storage";
import { createBlogApp } from "../src/app.ts";

const tempDirs: string[] = [];

function createTempDir(): string {
	const dir = mkdtempSync(join(tmpdir(), "cakebase-blog-test-"));
	tempDirs.push(dir);
	return dir;
}

// Valid 1x1 PNG (68 bytes)
const VALID_PNG = new Uint8Array([
	0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
	0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
	0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
	0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
	0x42, 0x60, 0x82,
]);

afterEach(() => {
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop()!;
		rmSync(dir, { recursive: true, force: true });
	}
});

describe("pocketbase-realtime-blog example", () => {
	test("appliance mode loads TOML collections & functions, enforces RLS, scans hero PNG via ClamAV, renders WebP, streams SSE publish, and resolves i18n fallback", async () => {
		const dataDir = createTempDir();
		const clamd = createMockClamdServer();

		const app = await createBlogApp({
			dataDir,
			masterKey: "test-master-key-blog-32-bytes!!!!",
			accessMode: "direct",
			clamAv: { host: clamd.hostname, port: clamd.port },
		});

		try {
			// 1. Verify HTML UI served with zero external CDN links
			const htmlRes = await app.fetch(new Request("http://localhost/"));
			expect(htmlRes.status).toBe(200);
			const html = await htmlRes.text();
			expect(html).toContain("/v1/realtime/collections/posts");
			expect(html).toContain("/v1/realtime/collections/comments");
			expect(html).not.toContain("https://cdn.");

			// 2. Register author & reader users
			const authorRegRes = await app.fetch(
				new Request("http://localhost/v1/auth/register", {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({
						email: "author@blog.local",
						password: "StrongPassword!123",
					}),
				}),
			);
			expect(authorRegRes.status).toBe(201);
			const authorAuth = (await authorRegRes.json()) as {
				user: { id: string };
				accessToken: string;
			};

			const readerRegRes = await app.fetch(
				new Request("http://localhost/v1/auth/register", {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({
						email: "reader@blog.local",
						password: "StrongPassword!456",
					}),
				}),
			);
			expect(readerRegRes.status).toBe(201);
			const readerAuth = (await readerRegRes.json()) as {
				user: { id: string };
				accessToken: string;
			};

			// 3. Upload valid PNG hero image -> quarantined (423) -> scan via mock clamd -> clean -> Bun.Image WebP render
			const uploadRes = await app.fetch(
				new Request("http://localhost/v1/storage/upload/media/hero-1.png", {
					method: "POST",
					headers: { "Content-Type": "image/png" },
					body: VALID_PNG,
				}),
			);
			expect(uploadRes.status).toBe(201);

			const quarantinedRes = await app.fetch(
				new Request("http://localhost/v1/storage/objects/media/hero-1.png"),
			);
			expect(quarantinedRes.status).toBe(423);

			const scanRes = await app.fetch(
				new Request("http://localhost/v1/storage/scan/media/hero-1.png", {
					method: "POST",
				}),
			);
			expect(scanRes.status).toBe(200);
			const scanJson = (await scanRes.json()) as {
				meta: { scanStatus: string };
				scan: { status: string };
			};
			expect(scanJson.meta.scanStatus).toBe("clean");
			expect(scanJson.scan.status).toBe("clean");

			const exp = Math.floor(Date.now() / 1000) + 300;
			const sig = signRenderUrl(
				{ bucket: "media", path: "hero-1.png", width: 64, format: "webp", exp },
				"test-master-key-blog-32-bytes!!!!",
			);
			const webpRes = await app.fetch(
				new Request(
					`http://localhost/v1/storage/render/media/hero-1.png?w=64&fmt=webp&exp=${exp}&sig=${encodeURIComponent(sig)}`,
					{
						headers: { Accept: "image/webp" },
					},
				),
			);
			expect(webpRes.status).toBe(200);
			expect(webpRes.headers.get("content-type")).toBe("image/webp");
			const webpBytes = new Uint8Array(await webpRes.arrayBuffer());
			expect(new TextDecoder().decode(webpBytes.subarray(0, 4))).toBe("RIFF");

			// 4. Author creates draft post
			const createDraftRes = await app.fetch(
				new Request("http://localhost/v1/collections/posts", {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						Authorization: `Bearer ${authorAuth.accessToken}`,
					},
					body: JSON.stringify({
						title: "Hello Appliance Mode",
						slug: "hello-appliance-mode",
						body: "Zero-config TOML collections + AST RLS.",
						status: "draft",
						author_id: authorAuth.user.id,
						hero_path: "hero-1.png",
					}),
				}),
			);
			expect(createDraftRes.status).toBe(201);
			const createdDraft = (await createDraftRes.json()) as { data: { id: string } };
			const postId = createdDraft.data.id;

			// 5. Draft post hidden from reader (403) while visible to author (200)
			const readerDraftRes = await app.fetch(
				new Request(`http://localhost/v1/collections/posts/${postId}`, {
					headers: { Authorization: `Bearer ${readerAuth.accessToken}` },
				}),
			);
			expect(readerDraftRes.status).toBe(403);

			const authorDraftRes = await app.fetch(
				new Request(`http://localhost/v1/collections/posts/${postId}`, {
					headers: { Authorization: `Bearer ${authorAuth.accessToken}` },
				}),
			);
			expect(authorDraftRes.status).toBe(200);

			// 6. Subscribe to live SSE /v1/realtime/collections/posts, publish via dynamically loaded RPC
			const sseAbort = new AbortController();
			const sseRes = await app.fetch(
				new Request("http://localhost/v1/realtime/collections/posts", {
					signal: sseAbort.signal,
				}),
			);
			expect(sseRes.status).toBe(200);
			const sseReader = sseRes.body!.getReader();
			const decoder = new TextDecoder();

			// Read initial connected event
			const firstChunk = await sseReader.read();
			expect(decoder.decode(firstChunk.value)).toContain("event: connected");

			// Publish post via dynamic functions/blog.ts RPC
			const pubResult = (await app.rpc.invokeRpc(
				"publishPost",
				{ postId },
				{ branch: "main", tenantId: "default" },
			)) as { post: { status: string } };
			expect(pubResult.post.status).toBe("published");

			const updateChunk = await sseReader.read();
			const updateText = decoder.decode(updateChunk.value);
			expect(updateText).toContain("event: update");
			expect(updateText).toContain("published");

			sseAbort.abort();

			// 7. Published post is now visible to reader (200)
			const readerPubRes = await app.fetch(
				new Request(`http://localhost/v1/collections/posts/${postId}`, {
					headers: { Authorization: `Bearer ${readerAuth.accessToken}` },
				}),
			);
			expect(readerPubRes.status).toBe(200);

			// 8. Dynamic getBlogStats RPC returns accurate count
			const stats = (await app.rpc.invokeRpc(
				"getBlogStats",
				{},
				{ branch: "main", tenantId: "default" },
			)) as { totalPosts: number; publishedPosts: number; draftPosts: number };
			expect(stats.totalPosts).toBe(1);
			expect(stats.publishedPosts).toBe(1);
			expect(stats.draftPosts).toBe(0);

			// 9. i18n fallback chain: fr-CA -> fr -> en
			const i18nRes = await app.fetch(new Request("http://localhost/v1/i18n/fr-CA/blog"));
			expect(i18nRes.status).toBe(200);
			const i18nData = (await i18nRes.json()) as {
				entries: Record<string, string>;
				fallbackChain?: string[];
			};
			expect(i18nData.entries.title).toBe("Blog en Temps Réel"); // from fr
			expect(i18nData.entries.welcomeBanner).toBe("Welcome to the realtime blog!"); // from en fallback
		} finally {
			await app.stop();
			clamd.stop();
		}
	});
});
