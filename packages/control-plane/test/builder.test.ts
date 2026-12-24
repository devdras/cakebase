import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SecretsVault, generateMasterKey } from "@cakebase/secrets";
import {
	EphemeralBuildOrchestrator,
	InMemoryCdnOffloader,
	LocalEphemeralMicroVmDriver,
} from "../src/builder.ts";
import type { FrameworkDetectionResult } from "../src/framework-detector.ts";

const tempDirs: string[] = [];
const vaults: SecretsVault[] = [];

function makeVault(): SecretsVault {
	const dir = mkdtempSync(join(tmpdir(), "cb-builder-test-"));
	tempDirs.push(dir);
	const vault = new SecretsVault({
		dbPath: join(dir, "secrets.db"),
		masterKey: generateMasterKey(),
	});
	vaults.push(vault);
	return vault;
}

const sampleDetection: FrameworkDetectionResult = {
	framework: "vite-spa",
	buildCommand: "bun run build",
	outputDir: "dist",
	staticDir: "dist",
	confidence: "high",
	signals: ["config:vite.config.ts"],
};

afterEach(() => {
	while (vaults.length > 0) {
		vaults.pop()!.close();
	}
	while (tempDirs.length > 0) {
		rmSync(tempDirs.pop()!, { recursive: true, force: true });
	}
});

describe("EphemeralBuildOrchestrator", () => {
	test("injects ONLY build_public secrets and never leaks runtime_secret values", async () => {
		const vault = makeVault();
		await vault.setSecret({
			projectId: "proj-1",
			branch: "main",
			key: "PUBLIC_API_URL",
			value: "https://api.public.example",
			scope: "build_public",
		});
		await vault.setSecret({
			projectId: "proj-1",
			branch: "main",
			key: "DATABASE_SECRET_PASSWORD",
			value: "super-secret-runtime-value-xyz",
			scope: "runtime_secret",
		});

		const driver = new LocalEphemeralMicroVmDriver();
		const cdn = new InMemoryCdnOffloader("https://cdn.example.com");
		const orchestrator = new EphemeralBuildOrchestrator({
			driver,
			cdn,
			secretsVault: vault,
		});

		const result = await orchestrator.runBuild({
			projectId: "proj-1",
			branch: "main",
			detection: sampleDetection,
			buildId: "bld-test-1",
		});

		const vm = driver.vms.get(result.vmId)!;
		expect(vm.destroyed).toBe(true);
		expect(vm.env.PUBLIC_API_URL).toBe("https://api.public.example");
		expect(vm.env.DATABASE_SECRET_PASSWORD).toBeUndefined();
		expect(JSON.stringify(vm.env)).not.toContain("super-secret-runtime-value-xyz");

		// Static assets offloaded to CDN
		expect(result.cdn.uploadedKeys).toEqual(["proj-1/main/bld-test-1/assets/app.js"]);
		expect(cdn.objects.has("proj-1/main/bld-test-1/assets/app.js")).toBe(true);
	});

	test("ALWAYS destroys the microVM in finally even when the build fails", async () => {
		const vault = makeVault();
		const driver = new LocalEphemeralMicroVmDriver({
			onExec: () => ({
				exitCode: 1,
				stdout: "",
				stderr: "boom: compile error",
			}),
		});
		const cdn = new InMemoryCdnOffloader();
		const orchestrator = new EphemeralBuildOrchestrator({
			driver,
			cdn,
			secretsVault: vault,
		});

		await expect(
			orchestrator.runBuild({
				projectId: "proj-fail",
				branch: "main",
				detection: sampleDetection,
			}),
		).rejects.toThrow(/boom: compile error/);

		expect(driver.vms.size).toBe(1);
		const [vm] = Array.from(driver.vms.values());
		expect(vm!.destroyed).toBe(true);
		expect(cdn.objects.size).toBe(0);
	});

	test("atomicBlueGreenSwap shifts traffic when /readyz returns 200", async () => {
		const vault = makeVault();
		const orchestrator = new EphemeralBuildOrchestrator({
			driver: new LocalEphemeralMicroVmDriver(),
			cdn: new InMemoryCdnOffloader(),
			secretsVault: vault,
		});

		const switched: string[] = [];
		const result = await orchestrator.atomicBlueGreenSwap({
			currentBlue: "https://blue.example.com",
			greenTarget: "https://green.example.com",
			fetchImpl: (async () => new Response("ok", { status: 200 })) as unknown as typeof fetch,
			switchTraffic: async (target) => {
				switched.push(target);
			},
		});

		expect(result).toEqual({
			swapped: true,
			rolledBack: false,
			activeTarget: "https://green.example.com",
		});
		expect(switched).toEqual(["https://green.example.com"]);
	});

	test("atomicBlueGreenSwap rolls back to blue when /readyz returns 503", async () => {
		const vault = makeVault();
		const orchestrator = new EphemeralBuildOrchestrator({
			driver: new LocalEphemeralMicroVmDriver(),
			cdn: new InMemoryCdnOffloader(),
			secretsVault: vault,
		});

		const switched: string[] = [];
		const result = await orchestrator.atomicBlueGreenSwap({
			currentBlue: "https://blue.example.com",
			greenTarget: "https://green.example.com",
			fetchImpl: (async () =>
				new Response("unavailable", { status: 503 })) as unknown as typeof fetch,
			switchTraffic: async (target) => {
				switched.push(target);
			},
		});

		expect(result.swapped).toBe(false);
		expect(result.rolledBack).toBe(true);
		expect(result.activeTarget).toBe("https://blue.example.com");
		expect(switched).toEqual([]);
	});
});
