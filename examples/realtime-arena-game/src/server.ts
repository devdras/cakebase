import { createArenaGame } from "./app.ts";

const port = Number(process.env.PORT ?? 8095);
const hostname = process.env.HOST ?? "127.0.0.1";

const arena = await createArenaGame({
	port,
	hostname,
});

const addr = await arena.start();
console.log(`Neon Orb Arena listening at ${addr.url}`);
console.log(`  Play:       ${addr.url}/`);
console.log(`  Admin UI:   ${addr.url}/_admin`);
console.log(`  WebSocket:  ${addr.url.replace(/^http/, "ws")}/ws/game/arena-1`);

const shutdown = async () => {
	console.log("\nShutting down Neon Orb Arena...");
	await arena.stop();
	process.exit(0);
};

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
