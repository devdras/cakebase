import { createWebApp } from "./app.ts";

const port = Number.parseInt(process.env.PORT ?? "3000", 10);
const hostname = process.env.HOST ?? "127.0.0.1";
const dataDir = process.env.CAKEBASE_DATA_DIR;

const app = await createWebApp({
	port: Number.isFinite(port) ? port : 3000,
	hostname,
	dataDir,
});

const addr = await app.start();
process.stdout.write(`Cakebase Web + Docs listening at ${addr.url}\n`);

let shuttingDown = false;
const shutdown = async (signal: string) => {
	if (shuttingDown) return;
	shuttingDown = true;
	process.stdout.write(`\nReceived ${signal}, shutting down gracefully...\n`);
	await app.stop();
	process.exit(0);
};

process.on("SIGINT", () => {
	void shutdown("SIGINT");
});
process.on("SIGTERM", () => {
	void shutdown("SIGTERM");
});
