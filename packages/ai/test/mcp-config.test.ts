import { describe, expect, test } from "bun:test";
import {
	assertDevMcpAllowed,
	assertProdMcpAllowed,
	McpDisabledError,
	resolveMcpConfig,
} from "../src/index.ts";

describe("mcp-config kill switches", () => {
	test("defaults to both disabled", () => {
		const cfg = resolveMcpConfig({});
		expect(cfg.devEnabled).toBe(false);
		expect(cfg.prodEnabled).toBe(false);
		expect(() => assertDevMcpAllowed(cfg)).toThrow(McpDisabledError);
		expect(() => assertProdMcpAllowed(cfg)).toThrow(McpDisabledError);
	});

	test("enables explicitly outside production", () => {
		const cfg = resolveMcpConfig({
			NODE_ENV: "development",
			MCP_DEV_ENABLED: "true",
			MCP_PROD_ENABLED: "1",
		});
		expect(cfg.devEnabled).toBe(true);
		expect(cfg.prodEnabled).toBe(true);
		expect(cfg.devBlockedReason).toBeUndefined();
		expect(() => assertDevMcpAllowed(cfg)).not.toThrow();
		expect(() => assertProdMcpAllowed(cfg)).not.toThrow();
	});

	test("hard-blocks dev MCP in NODE_ENV=production even when MCP_DEV_ENABLED=true", () => {
		const cfg = resolveMcpConfig({
			NODE_ENV: "production",
			MCP_DEV_ENABLED: "true",
			MCP_PROD_ENABLED: "true",
		});
		expect(cfg.devEnabled).toBe(false);
		expect(cfg.prodEnabled).toBe(true);
		expect(cfg.devBlockedReason).toBe("Dev MCP is hard-blocked in NODE_ENV=production");
		expect(() => assertDevMcpAllowed(cfg)).toThrow(McpDisabledError);
		try {
			assertDevMcpAllowed(cfg);
		} catch (err) {
			expect(err).toBeInstanceOf(McpDisabledError);
			expect((err as McpDisabledError).status).toBe(403);
		}
		expect(() => assertProdMcpAllowed(cfg)).not.toThrow();
	});

	test("hard-blocks dev MCP in NODE_ENV=production even with explicit override", () => {
		const cfg = resolveMcpConfig(
			{ NODE_ENV: "production" },
			{ devEnabled: true, prodEnabled: false },
		);
		expect(cfg.devEnabled).toBe(false);
		expect(cfg.devBlockedReason).toBe("Dev MCP is hard-blocked in NODE_ENV=production");
		expect(() => assertDevMcpAllowed(cfg)).toThrow(McpDisabledError);
	});
});
