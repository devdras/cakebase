import {
	type CakebaseInstance,
	type CollectionSchema,
	branchTopic,
	createCakebase,
	defineRpc,
	defineWorkflow,
	insertRecord,
	listRecords,
} from "@cakebase/core";
import { z } from "zod";
import {
	DOCS_ASSETS,
	EMBEDDED_DOCS_INDEX,
	type EmbeddedAsset,
	SITE_ASSETS,
} from "./embedded-site.ts";

export interface CreateWebAppOptions {
	dataDir?: string;
	port?: number;
	hostname?: string;
	masterKey?: string;
	branch?: string;
}

const CACHE_CONTROL = "public, max-age=300, stale-while-revalidate=86400";
const VALID_COLORS = new Set(["strawberry", "buttercream", "mint", "peach", "blueberry"]);

const WEB_COLLECTIONS: CollectionSchema[] = [
	{
		name: "waitlist_signups",
		fields: [
			{ name: "email", type: "text", required: true, unique: true },
			{ name: "plan_interest", type: "text" },
			{ name: "source", type: "text" },
			{ name: "created_at", type: "text", required: true },
		],
	},
	{
		name: "docs_feedback",
		fields: [
			{ name: "slug", type: "text", required: true },
			{ name: "helpful", type: "boolean", required: true },
			{ name: "comment", type: "text" },
			{ name: "created_at", type: "text", required: true },
		],
	},
	{
		name: "sandbox_notes",
		fields: [
			{ name: "author", type: "text", required: true },
			{ name: "message", type: "text", required: true },
			{ name: "color", type: "text", required: true },
			{ name: "created_at", type: "text", required: true },
		],
	},
];

function serveEmbeddedAsset(req: Request, asset: EmbeddedAsset | undefined): Response {
	if (!asset) {
		return new Response("Not Found", { status: 404 });
	}
	const ifNoneMatch = req.headers.get("if-none-match");
	if (ifNoneMatch && ifNoneMatch === asset.etag) {
		return new Response(null, {
			status: 304,
			headers: {
				ETag: asset.etag,
				"Cache-Control": CACHE_CONTROL,
			},
		});
	}
	const bytes = Buffer.from(asset.base64, "base64");
	return new Response(bytes, {
		status: 200,
		headers: {
			"Content-Type": asset.contentType,
			ETag: asset.etag,
			"Cache-Control": CACHE_CONTROL,
		},
	});
}

function buildSnippet(text: string, lowerQuery: string, tokens: string[]): string {
	const lower = text.toLowerCase();
	let pos = lower.indexOf(lowerQuery);
	if (pos === -1) {
		for (const token of tokens) {
			pos = lower.indexOf(token);
			if (pos !== -1) break;
		}
	}
	if (pos === -1) {
		return text.length > 150 ? `${text.slice(0, 150).trim()}…` : text;
	}
	const start = Math.max(0, pos - 48);
	const end = Math.min(text.length, pos + 112);
	return `${start > 0 ? "…" : ""}${text.slice(start, end).trim()}${end < text.length ? "…" : ""}`;
}

export async function createWebApp(opts: CreateWebAppOptions = {}): Promise<CakebaseInstance> {
	let instance: CakebaseInstance | null = null;
	const defaultBranch = opts.branch ?? "main";
	const topicVisitors = new Map<string, number>();

	const getTotalVisitors = (): number => {
		let total = 0;
		for (const count of topicVisitors.values()) total += count;
		return total;
	};

	const waitlistWelcome = defineWorkflow<{ email: string; source?: string }, { trapped: boolean }>({
		name: "waitlistWelcome",
		description: "Send a friendly welcome email when a user joins the Cakebase Cloud waitlist.",
		async run(ctx, step) {
			return step.run("send_welcome", async () => {
				if (!instance) {
					throw new Error("Cakebase instance not initialized");
				}
				const conn = await instance.branches.getConnection(ctx.branch);
				const email = ctx.input.email;
				const result = await instance.auth.sendEmail(conn, ctx.branch, ctx.tenantId, {
					to: email,
					subject: "Welcome to the Cakebase Cloud waitlist!",
					text: `Hey there! Thanks for joining the Cakebase Cloud waitlist (${email}).`,
					html: `<p>Hey there!</p><p>Thanks for joining the <strong>Cakebase Cloud</strong> waitlist (${email}).</p>`,
					template: "magic_link",
					locale: "en",
				});
				return { trapped: result.trapped };
			});
		},
	});

	const joinWaitlistRpc = defineRpc({
		name: "site.joinWaitlist",
		description: "Join the Cakebase Cloud waitlist with idempotent email deduplication.",
		input: z.object({
			email: z.string().trim().email().max(254),
			planInterest: z.string().trim().max(64).optional(),
			source: z.string().trim().max(64).optional(),
		}),
		risk: "write",
		handler: async (input, ctx) => {
			if (!instance) throw new Error("Cakebase instance not initialized");
			const email = input.email.toLowerCase();
			const branch = ctx.branch || defaultBranch;
			const conn = await instance.branches.getConnection(branch);

			const existing = await listRecords(conn, "waitlist_signups", ctx.tenantId);
			const found = existing.find((row) => String(row.email).toLowerCase() === email);
			if (found) {
				return {
					joined: true,
					alreadyJoined: true,
					total: existing.length,
				};
			}

			await insertRecord(conn, "waitlist_signups", ctx.tenantId, {
				email,
				plan_interest: input.planInterest ?? "hobby",
				source: input.source ?? "web",
				created_at: new Date().toISOString(),
			});

			const run = await instance.workflows.trigger(
				"waitlistWelcome",
				{ email, source: input.source ?? "web" },
				{ branch, tenantId: ctx.tenantId },
			);

			return {
				joined: true,
				alreadyJoined: false,
				total: existing.length + 1,
				workflowRunId: run.id,
			};
		},
	});

	const submitDocsFeedbackRpc = defineRpc({
		name: "site.submitDocsFeedback",
		description: "Record whether a documentation page was helpful.",
		input: z.object({
			slug: z.string().trim().min(1).max(120),
			helpful: z.boolean(),
			comment: z.string().trim().max(500).optional(),
		}),
		risk: "write",
		handler: async (input, ctx) => {
			if (!instance) throw new Error("Cakebase instance not initialized");
			const branch = ctx.branch || defaultBranch;
			const conn = await instance.branches.getConnection(branch);

			await insertRecord(conn, "docs_feedback", ctx.tenantId, {
				slug: input.slug,
				helpful: input.helpful ? 1 : 0,
				comment: input.comment ?? null,
				created_at: new Date().toISOString(),
			});

			const rows = await listRecords(conn, "docs_feedback", ctx.tenantId);
			const forSlug = rows.filter((r) => r.slug === input.slug);
			const helpfulCount = forSlug.filter(
				(r) => Number(r.helpful) === 1 || r.helpful === true,
			).length;
			const notHelpfulCount = forSlug.length - helpfulCount;

			return { slug: input.slug, helpfulCount, notHelpfulCount };
		},
	});

	const askDocsRpc = defineRpc({
		name: "site.askDocs",
		description: "Search embedded Cakebase documentation index with weighted ranking.",
		input: z.object({
			query: z.string().trim().min(1).max(200),
			limit: z.number().int().min(1).max(20).optional(),
		}),
		risk: "read",
		mcpExpose: true,
		handler: async (input) => {
			const lowerQuery = input.query.toLowerCase();
			const tokens = lowerQuery.split(/\s+/).filter(Boolean);
			const limit = input.limit ?? 5;

			const ranked = EMBEDDED_DOCS_INDEX.map((doc) => {
				const titleLower = doc.title.toLowerCase();
				const slugLower = doc.slug.toLowerCase();
				const sectionLower = doc.section.toLowerCase();
				const summaryLower = doc.summary.toLowerCase();
				const bodyLower = doc.plainText.toLowerCase();

				let score = 0;
				if (titleLower === lowerQuery || slugLower === lowerQuery) score += 200;
				else if (titleLower.includes(lowerQuery)) score += 120;
				if (summaryLower.includes(lowerQuery)) score += 65;
				if (sectionLower.includes(lowerQuery)) score += 30;
				if (bodyLower.includes(lowerQuery)) score += 45;

				for (const heading of doc.headings) {
					if (heading.toLowerCase().includes(lowerQuery)) score += 55;
				}

				let matchedTokens = 0;
				for (const token of tokens) {
					let hit = false;
					if (titleLower.includes(token)) {
						score += 40;
						hit = true;
					}
					if (slugLower.includes(token)) {
						score += 25;
						hit = true;
					}
					if (summaryLower.includes(token)) {
						score += 20;
						hit = true;
					}
					for (const heading of doc.headings) {
						if (heading.toLowerCase().includes(token)) {
							score += 18;
							hit = true;
							break;
						}
					}
					if (bodyLower.includes(token)) {
						score += 10;
						hit = true;
					}
					if (hit) matchedTokens++;
				}

				if (matchedTokens === 0 && score === 0) return null;
				if (tokens.length > 1 && matchedTokens < tokens.length) {
					score = Math.floor(score * 0.45);
				}

				const snippetSrc = bodyLower.includes(lowerQuery)
					? doc.plainText
					: summaryLower.includes(lowerQuery)
						? doc.summary
						: doc.plainText;

				return {
					slug: doc.slug,
					title: doc.title,
					section: doc.section,
					summary: doc.summary,
					snippet: buildSnippet(snippetSrc, lowerQuery, tokens),
					url: `/docs/${doc.slug}`,
					score,
				};
			})
				.filter((item): item is NonNullable<typeof item> => item !== null)
				.sort((a, b) => b.score - a.score)
				.slice(0, limit);

			return { query: input.query, results: ranked };
		},
	});

	const getLiveStatsRpc = defineRpc({
		name: "site.getLiveStats",
		description: "Return live dogfooded site counters.",
		input: z.object({}),
		risk: "read",
		handler: async (_input, ctx) => {
			if (!instance) throw new Error("Cakebase instance not initialized");
			const branch = ctx.branch || defaultBranch;
			const conn = await instance.branches.getConnection(branch);

			const [waitlist, notes, feedback] = await Promise.all([
				listRecords(conn, "waitlist_signups", ctx.tenantId),
				listRecords(conn, "sandbox_notes", ctx.tenantId),
				listRecords(conn, "docs_feedback", ctx.tenantId),
			]);

			return {
				waitlistCount: waitlist.length,
				notesCount: notes.length,
				docsCount: EMBEDDED_DOCS_INDEX.length,
				feedbackCount: feedback.length,
				activeVisitors: getTotalVisitors(),
			};
		},
	});

	const app = await createCakebase({
		...(opts.dataDir ? { dataDir: opts.dataDir } : {}),
		port: opts.port ?? 3000,
		hostname: opts.hostname ?? "127.0.0.1",
		...(opts.masterKey !== undefined ? { masterKey: opts.masterKey } : {}),
		accessMode: "direct",
		collections: WEB_COLLECTIONS,
		rpcs: [joinWaitlistRpc, submitDocsFeedbackRpc, askDocsRpc, getLiveStatsRpc],
		workflows: [waitlistWelcome],
		extraRoutes: (router) => {
			router.add("GET", "/", (ctx) => serveEmbeddedAsset(ctx.req, SITE_ASSETS["/index.html"]), {
				tag: "web",
			});
			router.add(
				"GET",
				"/favicon.svg",
				(ctx) => serveEmbeddedAsset(ctx.req, SITE_ASSETS["/favicon.svg"]),
				{ tag: "web" },
			);
			router.add("GET", "/site.js", (ctx) => serveEmbeddedAsset(ctx.req, SITE_ASSETS["/site.js"]), {
				tag: "web",
			});
			router.add(
				"GET",
				"/styles.css",
				(ctx) => serveEmbeddedAsset(ctx.req, SITE_ASSETS["/styles.css"]),
				{ tag: "web" },
			);
			router.add(
				"GET",
				"/assets/*path",
				(ctx) => serveEmbeddedAsset(ctx.req, SITE_ASSETS[`/assets/${ctx.params.path ?? ""}`]),
				{ tag: "web" },
			);

			// Embedded Docs SPA routes
			router.add("GET", "/docs", (ctx) => serveEmbeddedAsset(ctx.req, DOCS_ASSETS["/index.html"]), {
				tag: "docs",
			});
			router.add(
				"GET",
				"/docs/",
				(ctx) => serveEmbeddedAsset(ctx.req, DOCS_ASSETS["/index.html"]),
				{
					tag: "docs",
				},
			);
			router.add(
				"GET",
				"/docs/*path",
				(ctx) => {
					const rawPath = ctx.params.path ?? "";
					const assetKey = `/${rawPath.replace(/^\/+/, "")}`;
					if (DOCS_ASSETS[assetKey]) {
						return serveEmbeddedAsset(ctx.req, DOCS_ASSETS[assetKey]);
					}
					return serveEmbeddedAsset(ctx.req, DOCS_ASSETS["/index.html"]);
				},
				{ tag: "docs" },
			);
		},
		extraWebSockets: (wsRouter) => {
			wsRouter.add("/ws/playground", {
				async open(ws) {
					const topic = branchTopic(ws.data.requestContext, "playground");
					ws.subscribe(topic);

					const nextCount = (topicVisitors.get(topic) ?? 0) + 1;
					topicVisitors.set(topic, nextCount);

					let notes: Array<Record<string, unknown>>;
					try {
						const conn = await app.branches.getConnection(ws.data.requestContext.branch);
						const all = await listRecords(conn, "sandbox_notes", ws.data.requestContext.tenantId);
						notes = all.slice(-20).reverse();
					} catch {
						notes = [];
					}

					ws.send(JSON.stringify({ type: "init", visitors: nextCount, notes }));
					ws.publish(topic, JSON.stringify({ type: "visitors", count: nextCount }));
				},
				async message(ws, raw) {
					const topic = branchTopic(ws.data.requestContext, "playground");
					let parsed: { type?: string; author?: unknown; message?: unknown; color?: unknown };
					try {
						parsed = JSON.parse(String(raw)) as typeof parsed;
					} catch {
						return;
					}

					if (parsed.type === "cheer") {
						const payload = JSON.stringify({
							type: "cheer",
							visitors: topicVisitors.get(topic) ?? 1,
						});
						ws.send(payload);
						ws.publish(topic, payload);
						return;
					}

					if (parsed.type === "note") {
						const author =
							typeof parsed.author === "string" && parsed.author.trim()
								? parsed.author.trim().slice(0, 32)
								: "Anon Baker";
						const message =
							typeof parsed.message === "string" ? parsed.message.trim().slice(0, 160) : "";
						if (!message) return;
						const color =
							typeof parsed.color === "string" && VALID_COLORS.has(parsed.color)
								? parsed.color
								: "strawberry";
						const createdAt = new Date().toISOString();

						const noteRecord = {
							author,
							message,
							color,
							created_at: createdAt,
						};

						try {
							const conn = await app.branches.getConnection(ws.data.requestContext.branch);
							const inserted = await insertRecord(
								conn,
								"sandbox_notes",
								ws.data.requestContext.tenantId,
								noteRecord,
							);
							const payload = JSON.stringify({
								type: "note",
								note: { id: inserted.id, ...noteRecord },
							});
							ws.send(payload);
							ws.publish(topic, payload);
						} catch {
							// ignore write error
						}
					}
				},
				close(ws) {
					const topic = branchTopic(ws.data.requestContext, "playground");
					const nextCount = Math.max(0, (topicVisitors.get(topic) ?? 1) - 1);
					if (nextCount === 0) topicVisitors.delete(topic);
					else topicVisitors.set(topic, nextCount);
					ws.publish(topic, JSON.stringify({ type: "visitors", count: nextCount }));
				},
			});
		},
	});

	instance = app;
	return app;
}
