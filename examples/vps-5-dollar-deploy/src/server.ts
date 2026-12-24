import { join } from "node:path";
import {
	type CakebaseInstance,
	type CollectionSchema,
	type CreateCakebaseOptions,
	createCakebase,
} from "@cakebase/core";

export const VPS_COLLECTIONS: CollectionSchema[] = [
	{
		name: "tasks",
		fields: [
			{ name: "title", type: "text", required: true },
			{ name: "done", type: "boolean", required: true, defaultValue: false },
			{ name: "owner_email", type: "text", required: false },
		],
		indexes: [{ name: "idx_tasks_owner_email", fields: ["owner_email"] }],
	},
];

export interface CreateVpsBackendOptions extends Omit<CreateCakebaseOptions, "collections"> {
	env?: Record<string, string | undefined>;
}

function parseAllowedOrigins(raw: string | undefined): string[] | undefined {
	if (!raw) return undefined;
	const list = raw
		.split(",")
		.map((s) => s.trim())
		.filter(Boolean);
	return list.length > 0 ? list : undefined;
}

/**
 * Env-driven Cakebase backend.
 * Identical code runs locally (ACCESS_MODE=direct) and on a $5 VPS (ACCESS_MODE=proxy_only).
 */
export async function createVpsBackend(
	opts: CreateVpsBackendOptions = {},
): Promise<CakebaseInstance> {
	const { env = process.env, ...overrides } = opts;

	const accessModeEnv =
		env.ACCESS_MODE === "proxy_only" || env.ACCESS_MODE === "direct" ? env.ACCESS_MODE : "direct";

	const port = overrides.port ?? Number(env.PORT ?? 8080);
	const hostname = overrides.hostname ?? env.HOST ?? "127.0.0.1";
	const dataDir = overrides.dataDir ?? env.CAKEBASE_DATA_DIR ?? join(process.cwd(), ".cakebase");
	const masterKey = overrides.masterKey ?? env.CAKEBASE_MASTER_KEY;
	const accessMode = overrides.accessMode ?? accessModeEnv;
	const proxySecret = overrides.proxySecret ?? env.CAKEBASE_PROXY_SECRET;
	const allowedOrigins = overrides.allowedOrigins ?? parseAllowedOrigins(env.ALLOWED_ORIGINS);

	return createCakebase({
		port,
		hostname,
		dataDir,
		masterKey,
		accessMode,
		proxySecret,
		allowedOrigins,
		...overrides,
		collections: VPS_COLLECTIONS,
	});
}

if (import.meta.main) {
	const app = await createVpsBackend();
	const addr = await app.start();
	const mode = app.config.accessMode ?? "direct";
	console.log(`Cakebase VPS backend listening at ${addr.url} (ACCESS_MODE=${mode})`);
	console.log(`  Health:   ${addr.url}/healthz`);
	console.log(`  Ready:    ${addr.url}/readyz`);
	console.log(`  Admin UI: ${addr.url}/_admin`);

	const shutdown = async () => {
		console.log("\nReceived shutdown signal, draining gracefully...");
		await app.stop();
		process.exit(0);
	};

	process.on("SIGINT", shutdown);
	process.on("SIGTERM", shutdown);
}
