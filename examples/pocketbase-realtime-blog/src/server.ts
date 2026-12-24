import { createBlogApp } from "./app.ts";

const port = Number.parseInt(process.env.PORT ?? "8092", 10);

const app = await createBlogApp({
	port,
	hostname: process.env.HOST ?? "127.0.0.1",
});

const address = await app.start();
console.log(`Realtime Blog CMS running at ${address.url}`);

const shutdown = async () => {
	await app.stop();
	process.exit(0);
};

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
