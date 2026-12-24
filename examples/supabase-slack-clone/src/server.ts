import { createSlackBackend } from "./backend.ts";
import { createSlackBff } from "./bff.ts";

const BACKEND_PORT = Number(process.env.BACKEND_PORT ?? 8093);
const BFF_PORT = Number(process.env.PORT ?? 3003);
const PROXY_SECRET = process.env.CAKEBASE_PROXY_SECRET ?? "slack-demo-proxy-secret-change-me";

const backend = await createSlackBackend({
	port: BACKEND_PORT,
	proxySecret: PROXY_SECRET,
	accessMode: "proxy_only",
	allowedOrigins: [`http://localhost:${BFF_PORT}`, `http://127.0.0.1:${BFF_PORT}`],
});

const backendAddr = await backend.start();
const bff = createSlackBff({
	backendUrl: backendAddr.url,
	proxySecret: PROXY_SECRET,
	port: BFF_PORT,
});

console.log(`Cakebase Slack Clone backend (proxy_only): ${backendAddr.url}`);
console.log(`Cakebase Slack Clone BFF & Chat SPA:       ${bff.url}`);

const shutdown = async () => {
	bff.stop();
	await backend.stop();
	process.exit(0);
};

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
