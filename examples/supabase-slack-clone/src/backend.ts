import {
	branchTopic,
	type CakebaseInstance,
	type CollectionSchema,
	createCakebase,
} from "@cakebase/core";

export interface SlackBackendOptions {
	dataDir?: string;
	port?: number;
	hostname?: string;
	accessMode?: "proxy_only" | "direct";
	proxySecret?: string;
	allowedOrigins?: string[];
	masterKey?: string;
	jwtSecret?: string;
}

export const SLACK_ORG_RLS = "row.org_id in auth.orgIds || hasRole('admin')";

export const SLACK_COLLECTIONS: CollectionSchema[] = [
	{
		name: "channels",
		fields: [
			{ name: "name", type: "text", required: true },
			{ name: "org_id", type: "text", required: true },
			{ name: "description", type: "text" },
		],
		indexes: [{ name: "idx_channels_org_id", fields: ["org_id"] }],
		rls: {
			read: SLACK_ORG_RLS,
			write: SLACK_ORG_RLS,
			delete: SLACK_ORG_RLS,
		},
	},
	{
		name: "messages",
		fields: [
			{ name: "channel_id", type: "text", required: true },
			{ name: "org_id", type: "text", required: true },
			{ name: "author_id", type: "text", required: true },
			{ name: "author_email", type: "text", required: true },
			{ name: "body", type: "text", required: true },
		],
		indexes: [
			{ name: "idx_messages_channel_id", fields: ["channel_id"] },
			{ name: "idx_messages_org_id", fields: ["org_id"] },
		],
		rls: {
			read: SLACK_ORG_RLS,
			write: SLACK_ORG_RLS,
			delete: SLACK_ORG_RLS,
		},
	},
];

export interface SlackWsMessage {
	type: "chat" | "typing" | "presence";
	channelId: string;
	authorId?: string;
	authorEmail?: string;
	body?: string;
	typing?: boolean;
	status?: "joined" | "left";
	timestamp: string;
}

function parseWsPayload(raw: string | Buffer): Record<string, unknown> | null {
	try {
		const text = typeof raw === "string" ? raw : raw.toString("utf8");
		const parsed = JSON.parse(text) as unknown;
		return parsed && typeof parsed === "object" && !Array.isArray(parsed)
			? (parsed as Record<string, unknown>)
			: null;
	} catch {
		return null;
	}
}

export async function createSlackBackend(
	opts: SlackBackendOptions = {},
): Promise<CakebaseInstance> {
	const proxySecret =
		opts.proxySecret ?? process.env.CAKEBASE_PROXY_SECRET ?? "slack-demo-proxy-secret-change-me";
	const accessMode = opts.accessMode ?? "proxy_only";
	const allowedOrigins = opts.allowedOrigins ?? ["http://localhost:3003", "http://127.0.0.1:3003"];
	const masterKey =
		opts.masterKey ??
		process.env.CAKEBASE_MASTER_KEY ??
		"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

	const roomPresence = new Map<string, Set<string>>();

	let cb!: CakebaseInstance;
	cb = await createCakebase({
		dataDir: opts.dataDir,
		port: opts.port ?? 8093,
		hostname: opts.hostname ?? "127.0.0.1",
		accessMode,
		proxySecret,
		allowedOrigins,
		masterKey,
		jwtSecret: opts.jwtSecret,
		collections: SLACK_COLLECTIONS,
		extraWebSockets: (wsRouter) => {
			wsRouter.add("/ws/chat/:channelId", {
				upgrade: (ctx) => {
					const userEmail = ctx.url.searchParams.get("email") ?? "anonymous";
					const userId = ctx.url.searchParams.get("userId") ?? crypto.randomUUID();
					return { userEmail, userId };
				},
				open: (ws) => {
					const channelId = ws.data.params.channelId ?? "general";
					const topic = branchTopic(ws.data.requestContext, `chat:${channelId}`);
					ws.data.state.topic = topic;
					ws.data.state.channelId = channelId;

					ws.subscribe(topic);

					const userId = String(ws.data.state.userId ?? "anonymous");
					const userEmail = String(ws.data.state.userEmail ?? "anonymous");

					let members = roomPresence.get(topic);
					if (!members) {
						members = new Set();
						roomPresence.set(topic, members);
					}
					members.add(userEmail);

					const event: SlackWsMessage = {
						type: "presence",
						channelId,
						authorId: userId,
						authorEmail: userEmail,
						status: "joined",
						timestamp: new Date().toISOString(),
					};
					cb.server.publish(topic, JSON.stringify(event));
				},
				message: (ws, raw) => {
					const channelId = String(
						ws.data.state.channelId ?? ws.data.params.channelId ?? "general",
					);
					const topic = String(
						ws.data.state.topic ?? branchTopic(ws.data.requestContext, `chat:${channelId}`),
					);
					const parsed = parseWsPayload(raw);
					if (!parsed) return;

					const msgType =
						parsed.type === "typing" || parsed.type === "presence" ? parsed.type : "chat";
					const event: SlackWsMessage = {
						type: msgType,
						channelId,
						authorId:
							typeof parsed.authorId === "string"
								? parsed.authorId
								: String(ws.data.state.userId ?? ""),
						authorEmail:
							typeof parsed.authorEmail === "string"
								? parsed.authorEmail
								: String(ws.data.state.userEmail ?? "anonymous"),
						body: typeof parsed.body === "string" ? parsed.body : undefined,
						typing: typeof parsed.typing === "boolean" ? parsed.typing : undefined,
						status:
							parsed.status === "joined" || parsed.status === "left" ? parsed.status : undefined,
						timestamp: new Date().toISOString(),
					};

					const encoded = JSON.stringify(event);
					if (msgType === "typing") {
						ws.publish(topic, encoded);
					} else {
						cb.server.publish(topic, encoded);
					}
				},
				close: (ws) => {
					const channelId = String(
						ws.data.state.channelId ?? ws.data.params.channelId ?? "general",
					);
					const topic = String(
						ws.data.state.topic ?? branchTopic(ws.data.requestContext, `chat:${channelId}`),
					);
					const userId = String(ws.data.state.userId ?? "anonymous");
					const userEmail = String(ws.data.state.userEmail ?? "anonymous");

					const members = roomPresence.get(topic);
					if (members) {
						members.delete(userEmail);
						if (members.size === 0) roomPresence.delete(topic);
					}

					ws.unsubscribe(topic);

					const event: SlackWsMessage = {
						type: "presence",
						channelId,
						authorId: userId,
						authorEmail: userEmail,
						status: "left",
						timestamp: new Date().toISOString(),
					};
					cb.server.publish(topic, JSON.stringify(event));
				},
			});
		},
	});

	return cb;
}
