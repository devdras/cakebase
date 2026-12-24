import { createBunDesktopApp } from "./app.ts";

const port = Number(process.env.PORT ?? 8096);
const app = await createBunDesktopApp({ port });
const addr = await app.start();

console.log(`Cakebase QuickDesk running at ${addr.url} (in-process Library Mode)`);

const shutdown = async () => {
	await app.stop();
	process.exit(0);
};

process.on("SIGINT", () => {
	void shutdown();
});
process.on("SIGTERM", () => {
	void shutdown();
});
