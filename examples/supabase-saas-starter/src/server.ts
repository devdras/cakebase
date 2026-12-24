import { createBrowserClient } from "@cakebase/sdk/client";
import { createServerClient } from "@cakebase/sdk/server";
import { createSaasStarter } from "./app.ts";

const PORT = Number(process.env.PORT ?? 8094);
const starter = await createSaasStarter({ port: PORT });
const addr = await starter.start();

// Demonstrate @cakebase/sdk/server and @cakebase/sdk/client helpers
const serverClient = createServerClient({ baseUrl: addr.url, branch: "main", tenantId: "default" });
const browserClient = createBrowserClient({
	baseUrl: addr.url,
	branch: "main",
	tenantId: "default",
});
const subscriptionsQuery = browserClient.collectionQueryOptions("subscriptions");

console.log(`Cakebase SaaS Starter listening on ${addr.url}`);
console.log(`SDK server client baseUrl: ${serverClient.baseUrl}`);
console.log(`SDK browser queryKey example: ${JSON.stringify(subscriptionsQuery.queryKey)}`);

const shutdown = async () => {
	await starter.stop();
	process.exit(0);
};

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
