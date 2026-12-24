export interface McpConfig {
	devEnabled: boolean;
	prodEnabled: boolean;
	nodeEnv: string;
	devBlockedReason?: string;
}

export interface McpConfigOverrides {
	devEnabled?: boolean;
	prodEnabled?: boolean;
}

export class McpDisabledError extends Error {
	readonly status = 403;
	readonly mode: "dev" | "prod";

	constructor(mode: "dev" | "prod", message: string) {
		super(message);
		this.name = "McpDisabledError";
		this.mode = mode;
	}
}

function parseExplicitTrue(value: string | undefined): boolean {
	if (!value) return false;
	const normalized = value.trim().toLowerCase();
	return normalized === "true" || normalized === "1";
}

export function resolveMcpConfig(
	env: Record<string, string | undefined> = process.env,
	overrides?: McpConfigOverrides,
): McpConfig {
	const nodeEnv = env.NODE_ENV ?? "development";
	const requestedDev =
		overrides?.devEnabled !== undefined
			? overrides.devEnabled === true
			: parseExplicitTrue(env.MCP_DEV_ENABLED);
	const prodEnabled =
		overrides?.prodEnabled !== undefined
			? overrides.prodEnabled === true
			: parseExplicitTrue(env.MCP_PROD_ENABLED);

	if (nodeEnv === "production") {
		return {
			devEnabled: false,
			prodEnabled,
			nodeEnv,
			devBlockedReason: "Dev MCP is hard-blocked in NODE_ENV=production",
		};
	}

	return {
		devEnabled: requestedDev,
		prodEnabled,
		nodeEnv,
	};
}

export function assertDevMcpAllowed(cfg: McpConfig): void {
	if (cfg.nodeEnv === "production") {
		throw new McpDisabledError(
			"dev",
			cfg.devBlockedReason ?? "Dev MCP is hard-blocked in NODE_ENV=production",
		);
	}
	if (!cfg.devEnabled) {
		throw new McpDisabledError(
			"dev",
			"Dev MCP is disabled. Set MCP_DEV_ENABLED=true outside production to enable it.",
		);
	}
}

export function assertProdMcpAllowed(cfg: McpConfig): void {
	if (!cfg.prodEnabled) {
		throw new McpDisabledError(
			"prod",
			"Prod MCP is disabled. Set MCP_PROD_ENABLED=true to enable it.",
		);
	}
}
