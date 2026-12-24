import {
	type CakebaseInstance,
	defineRpc,
	getRecord,
	listRecords,
	updateRecord,
} from "@cakebase/core";
import { z } from "zod";

let boundApp: CakebaseInstance | null = null;

/**
 * Bind the running CakebaseInstance so dynamically loaded Appliance Mode RPCs
 * can query collections and publish realtime SSE/WebSocket events.
 */
export function bindBlogApp(app: CakebaseInstance): void {
	boundApp = app;
}

function requireApp(): CakebaseInstance {
	if (!boundApp) {
		throw new Error("Blog app is not bound yet; call bindBlogApp(app) during startup");
	}
	return boundApp;
}

export const publishPost = defineRpc({
	name: "publishPost",
	description: "Transition a blog post to published status and broadcast a realtime update event",
	input: z.object({
		postId: z.string().min(1),
	}),
	output: z.object({
		post: z.record(z.string(), z.unknown()),
	}),
	risk: "write",
	handler: async (input, ctx) => {
		const app = requireApp();
		const conn = await app.branches.getConnection(ctx.branch);
		const existing = await getRecord(conn, "posts", ctx.tenantId, input.postId);
		if (!existing) {
			throw new Error(`Post "${input.postId}" not found`);
		}

		const updated = await updateRecord(conn, "posts", ctx.tenantId, input.postId, {
			status: "published",
		});
		if (!updated) {
			throw new Error(`Failed to publish post "${input.postId}"`);
		}

		app.server.realtimeHub.publishCollectionEvent({
			type: "update",
			collection: "posts",
			branch: ctx.branch,
			tenantId: ctx.tenantId,
			recordId: String(updated.id ?? input.postId),
			record: updated,
		});

		return { post: updated };
	},
});

export const getBlogStats = defineRpc({
	name: "getBlogStats",
	description: "Return counts of published posts, draft posts, and comments",
	input: z.object({}),
	output: z.object({
		totalPosts: z.number().int().nonnegative(),
		publishedPosts: z.number().int().nonnegative(),
		draftPosts: z.number().int().nonnegative(),
		totalComments: z.number().int().nonnegative(),
	}),
	risk: "read",
	handler: async (_input, ctx) => {
		const app = requireApp();
		const conn = await app.branches.getConnection(ctx.branch);
		const posts = await listRecords(conn, "posts", ctx.tenantId);
		const comments = await listRecords(conn, "comments", ctx.tenantId);
		const publishedPosts = posts.filter((p) => p.status === "published").length;

		return {
			totalPosts: posts.length,
			publishedPosts,
			draftPosts: posts.length - publishedPosts,
			totalComments: comments.length,
		};
	},
});
