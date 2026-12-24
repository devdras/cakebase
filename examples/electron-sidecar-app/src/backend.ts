import {
	type CakebaseInstance,
	type CollectionSchema,
	branchTopic,
	createCakebase,
	defineRpc,
	defineWorkflow,
	getRecord,
	insertRecord,
	listRecords,
	updateRecord,
} from "@cakebase/core";
import { z } from "zod";

export const DESKTOP_COLLECTIONS: CollectionSchema[] = [
	{
		name: "notes",
		fields: [
			{ name: "title", type: "text", required: true },
			{ name: "body", type: "text" },
			{ name: "pinned", type: "boolean", defaultValue: false },
		],
	},
	{
		name: "sync_log",
		fields: [
			{ name: "direction", type: "text", required: true },
			{ name: "summary", type: "text", required: true },
		],
	},
];

export interface CreateDesktopBackendOptions {
	port?: number;
	hostname?: string;
	dataDir?: string;
	masterKey?: string | Uint8Array;
	accessMode?: "proxy_only" | "direct";
	proxySecret?: string;
	workflowPollMs?: number;
}

interface CloudSyncInput {
	direction?: "push" | "pull";
}

interface CloudSyncOutput {
	direction: "push" | "pull";
	noteCount: number;
	summary: string;
	syncLogId: string;
}

export async function createDesktopBackend(
	opts: CreateDesktopBackendOptions = {},
): Promise<CakebaseInstance> {
	const proxySecret = opts.proxySecret ?? process.env.CAKEBASE_PROXY_SECRET;
	const accessMode = opts.accessMode ?? "proxy_only";

	let appRef: CakebaseInstance | null = null;

	const cloudSyncWorkflow = defineWorkflow<CloudSyncInput, CloudSyncOutput>({
		name: "cloudSyncWorkflow",
		description: "Snapshots local notes and records a durable sync_log entry.",
		steps: ["snapshot", "record_sync"],
		async run(ctx, step) {
			const direction = ctx.input.direction === "pull" ? "pull" : "push";
			const app = appRef;
			if (!app) {
				throw new Error("Desktop backend is not initialized yet");
			}
			const conn = await app.branches.getConnection(ctx.branch);

			const noteCount = await step.run("snapshot", async () => {
				const notes = await listRecords(conn, "notes", ctx.tenantId);
				return notes.length;
			});

			const recorded = await step.run("record_sync", async () => {
				const timestamp = new Date().toISOString();
				const summary = `${direction.toUpperCase()} synced ${noteCount} note${noteCount === 1 ? "" : "s"} at ${timestamp}`;
				const row = await insertRecord(conn, "sync_log", ctx.tenantId, {
					direction,
					summary,
				});
				app.server.realtimeHub.publishCollectionEvent({
					type: "create",
					collection: "sync_log",
					branch: ctx.branch,
					tenantId: ctx.tenantId,
					recordId: String(row.id),
					record: row,
				});
				return {
					syncLogId: String(row.id),
					summary,
				};
			});

			return {
				direction,
				noteCount,
				summary: recorded.summary,
				syncLogId: recorded.syncLogId,
			};
		},
	});

	const togglePinRpc = defineRpc({
		name: "desktop.togglePin",
		description: "Toggles the pinned flag on a note and publishes a realtime update.",
		input: z.object({
			id: z.string().min(1),
		}),
		risk: "write",
		async handler(input, ctx) {
			const app = appRef;
			if (!app) {
				throw new Error("Desktop backend is not initialized yet");
			}
			const conn = await app.branches.getConnection(ctx.branch);
			const existing = await getRecord(conn, "notes", ctx.tenantId, input.id);
			if (!existing) {
				throw new Error(`Note '${input.id}' not found`);
			}

			const nextPinned = !existing.pinned;
			const updated = await updateRecord(conn, "notes", ctx.tenantId, input.id, {
				pinned: nextPinned,
			});
			if (!updated) {
				throw new Error(`Failed to update note '${input.id}'`);
			}

			app.server.realtimeHub.publishCollectionEvent({
				type: "update",
				collection: "notes",
				branch: ctx.branch,
				tenantId: ctx.tenantId,
				recordId: String(updated.id),
				record: updated,
			});

			return updated;
		},
	});

	const exportMarkdownRpc = defineRpc({
		name: "desktop.exportMarkdown",
		description: "Exports all notes as a formatted Markdown document.",
		input: z.object({}).optional().default({}),
		risk: "read",
		async handler(_input, ctx) {
			const app = appRef;
			if (!app) {
				throw new Error("Desktop backend is not initialized yet");
			}
			const conn = await app.branches.getConnection(ctx.branch);
			const notes = await listRecords(conn, "notes", ctx.tenantId);

			const sorted = [...notes].sort((a, b) => {
				const pinDiff = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
				if (pinDiff !== 0) return pinDiff;
				return String(a.title ?? "").localeCompare(String(b.title ?? ""));
			});

			if (sorted.length === 0) {
				return "# Cakebase Desktop Notes\n\n_No notes yet._\n";
			}

			const sections = sorted.map((note) => {
				const badge = note.pinned ? " [Pinned]" : "";
				const title = String(note.title ?? "Untitled");
				const body = typeof note.body === "string" ? note.body.trim() : "";
				return body ? `## ${title}${badge}\n\n${body}` : `## ${title}${badge}`;
			});

			return `# Cakebase Desktop Notes\n\n${sections.join("\n\n---\n\n")}\n`;
		},
	});

	const triggerSyncRpc = defineRpc({
		name: "desktop.triggerSync",
		description: "Triggers the durable cloudSyncWorkflow and returns its runId.",
		input: z
			.object({
				direction: z.enum(["push", "pull"]).optional(),
			})
			.optional()
			.default({}),
		risk: "write",
		async handler(input, ctx) {
			const app = appRef;
			if (!app) {
				throw new Error("Desktop backend is not initialized yet");
			}
			const direction = input.direction ?? "push";
			const run = await app.workflows.trigger(
				"cloudSyncWorkflow",
				{ direction },
				{
					branch: ctx.branch,
					tenantId: ctx.tenantId,
				},
			);
			return { runId: run.id };
		},
	});

	const unsubscribers = new Map<string, () => void>();

	const app = await createCakebase({
		mode: "library",
		accessMode,
		...(proxySecret ? { proxySecret } : {}),
		hostname: opts.hostname ?? "127.0.0.1",
		port: opts.port ?? 0,
		...(opts.dataDir ? { dataDir: opts.dataDir } : {}),
		...(opts.masterKey ? { masterKey: opts.masterKey } : {}),
		collections: DESKTOP_COLLECTIONS,
		rpcs: [togglePinRpc, exportMarkdownRpc, triggerSyncRpc],
		workflows: [cloudSyncWorkflow],
		extraWebSockets(wsRouter) {
			wsRouter.add("/ws/notes", {
				open(ws) {
					const topic = branchTopic(ws.data.requestContext, "collection:notes");
					ws.subscribe(topic);

					if (!unsubscribers.has(topic)) {
						const unsub = app.server.realtimeHub.subscribe(topic, (event) => {
							const payload = JSON.stringify({
								type: "note_event",
								event,
							});
							try {
								app.server.publish(topic, payload);
							} catch {
								// Server may already be stopping.
							}
						});
						unsubscribers.set(topic, unsub);
					}

					ws.send(
						JSON.stringify({
							type: "connected",
							topic,
						}),
					);
				},
				message(ws, message) {
					const topic = branchTopic(ws.data.requestContext, "collection:notes");
					const text = typeof message === "string" ? message : new TextDecoder().decode(message);
					if (text === "ping") {
						ws.send(JSON.stringify({ type: "pong", ts: Date.now() }));
						return;
					}
					ws.publish(topic, text);
				},
				close() {
					// Topic cleanup handled by server shutdown; subscribers are lightweight.
				},
			});
		},
	});

	appRef = app;
	app.workflows.start(opts.workflowPollMs ?? 20);

	return app;
}
