import { createDesktopBackend } from "./backend.ts";

const port = Number(process.env.PORT ?? "0");
const hostname = process.env.HOST ?? "127.0.0.1";
const dataDir = process.env.CAKEBASE_DATA_DIR || undefined;
const masterKey = process.env.CAKEBASE_MASTER_KEY || undefined;
const rawAccessMode = process.env.ACCESS_MODE;
const accessMode = rawAccessMode === "direct" ? "direct" : "proxy_only";
const proxySecret = process.env.CAKEBASE_PROXY_SECRET || undefined;

const app = await createDesktopBackend({
	port: Number.isFinite(port) ? port : 0,
	hostname,
	dataDir,
	masterKey,
	accessMode,
	proxySecret,
});

const addr = await app.start();

// Emit exactly one machine-parseable readiness line for the Electron Main process.
process.stdout.write(
	`${JSON.stringify({
		cakebaseReady: true,
		url: addr.url,
		port: addr.port,
	})}\n`,
);

let shuttingDown = false;
const shutdown = async () => {
	if (shuttingDown) return;
	shuttingDown = true;
	await app.stop();
	process.exit(0);
};

process.on("SIGINT", () => {
	void shutdown();
});
process.on("SIGTERM", () => {
	void shutdown();
});
