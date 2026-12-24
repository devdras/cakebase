import { createBeszelMonitor } from "./app.ts";

const port = Number.parseInt(process.env.PORT ?? "8091", 10);

const app = await createBeszelMonitor({
	port,
	hostname: process.env.HOST ?? "127.0.0.1",
	dataDir: process.env.CAKEBASE_DATA_DIR ?? ".cakebase-beszel",
	accessMode: "direct",
});

const address = await app.start();
console.log(`Beszel Monitor running at ${address.url}`);

const shutdown = async () => {
	await app.stop();
	process.exit(0);
};

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
