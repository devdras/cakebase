import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { assertDevMcpAllowed, type McpConfig } from "./mcp-config.ts";
import { createDevMcpServer, type DevMcpDeps } from "./mcp-dev.ts";

export async function startDevMcpStdio(
	deps: DevMcpDeps,
	mcpConfig: McpConfig,
): Promise<StdioServerTransport> {
	// Hard kill switch check BEFORE touching stdout/stdio
	assertDevMcpAllowed(mcpConfig);

	const server = createDevMcpServer(deps);
	const transport = new StdioServerTransport();
	await server.connect(transport);
	return transport;
}
