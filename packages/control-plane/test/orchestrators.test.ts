import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { FlyMachinesAdapter } from "../src/orchestrators/fly-machines.ts";
import { FlySpritesAdapter } from "../src/orchestrators/fly-sprites.ts";
import { K8sByocAdapter } from "../src/orchestrators/k8s-byoc.ts";

describe("FlyMachinesAdapter", () => {
	test("blueGreenDeploy swaps traffic and destroys old blue machine on success", async () => {
		const calls: Array<{ method: string; url: string }> = [];
		const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
			const url = typeof input === "string" ? input : input.toString();
			const method = init?.method ?? "GET";
			calls.push({ method, url });

			if (method === "POST" && url.endsWith("/machines")) {
				return Response.json({ id: "mach-green-1", name: "prod-green", state: "created" });
			}
			if (method === "GET" && url.includes("/wait?")) {
				return Response.json({ ok: true });
			}
			if (method === "DELETE") {
				return Response.json({ ok: true });
			}
			return new Response("not found", { status: 404 });
		}) as unknown as typeof fetch;

		const adapter = new FlyMachinesAdapter({
			apiToken: "fly-token",
			appName: "cakebase-app",
			fetchImpl: mockFetch,
		});

		const switchedTo: string[] = [];
		const result = await adapter.blueGreenDeploy({
			env: "prod",
			image: "ghcr.io/cakebase/app:v2",
			currentBlueMachineId: "mach-blue-0",
			checkReadyz: async () => true,
			switchTraffic: async (m) => {
				switchedTo.push(m.id);
			},
		});

		expect(result.swapped).toBe(true);
		expect(result.rolledBack).toBe(false);
		expect(result.activeMachineId).toBe("mach-green-1");
		expect(result.destroyedMachineId).toBe("mach-blue-0");
		expect(switchedTo).toEqual(["mach-green-1"]);
		expect(calls.some((c) => c.method === "DELETE" && c.url.includes("mach-blue-0"))).toBe(
			true,
		);
	});

	test("blueGreenDeploy destroys failed green machine and keeps blue on /readyz failure", async () => {
		const deleted: string[] = [];
		const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
			const url = typeof input === "string" ? input : input.toString();
			const method = init?.method ?? "GET";

			if (method === "POST" && url.endsWith("/machines")) {
				return Response.json({ id: "mach-green-bad", name: "prod-green", state: "created" });
			}
			if (method === "GET" && url.includes("/wait?")) {
				return Response.json({ ok: true });
			}
			if (method === "DELETE") {
				deleted.push(url);
				return Response.json({ ok: true });
			}
			return new Response("not found", { status: 404 });
		}) as unknown as typeof fetch;

		const adapter = new FlyMachinesAdapter({
			apiToken: "fly-token",
			appName: "cakebase-app",
			fetchImpl: mockFetch,
		});

		const switchedTo: string[] = [];
		const result = await adapter.blueGreenDeploy({
			env: "prod",
			image: "ghcr.io/cakebase/app:bad",
			currentBlueMachineId: "mach-blue-0",
			checkReadyz: async () => false,
			switchTraffic: async (m) => {
				switchedTo.push(m.id);
			},
		});

		expect(result.swapped).toBe(false);
		expect(result.rolledBack).toBe(true);
		expect(result.activeMachineId).toBe("mach-blue-0");
		expect(result.destroyedMachineId).toBe("mach-green-bad");
		expect(switchedTo).toEqual([]);
		expect(deleted.some((u) => u.includes("mach-green-bad"))).toBe(true);
	});
});

describe("FlySpritesAdapter", () => {
	test("creates preview, hibernates after idle timeout, wakes, and destroys", async () => {
		const calls: string[] = [];
		const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
			const url = typeof input === "string" ? input : input.toString();
			calls.push(`${init?.method ?? "GET"} ${url}`);
			if (url.endsWith("/sprites") && init?.method === "POST") {
				return Response.json({
					id: "sprite-p1-pr-42",
					url: "https://sprite-p1-pr-42.sprites.dev",
				});
			}
			return Response.json({ ok: true });
		}) as unknown as typeof fetch;

		const sprites = new FlySpritesAdapter({
			apiToken: "tok",
			appName: "cakebase-previews",
			fetchImpl: mockFetch,
		});

		const preview = await sprites.createPreview({
			projectId: "p1",
			prNumber: 42,
			branch: "feat/login",
			image: "oven/bun:1.4.5",
			idleTimeoutMs: 60_000,
			nowMs: 1_000,
		});
		expect(preview.status).toBe("active");
		expect(sprites.listPreviews("p1")).toHaveLength(1);

		// Touch activity -> not yet idle at 65_000
		sprites.touchActivity(preview.id, 30_000);
		expect(await sprites.hibernateIdlePreviews(65_000)).toHaveLength(0);

		// Idle at 95_000 -> hibernates
		const hibernated = await sprites.hibernateIdlePreviews(95_000);
		expect(hibernated).toHaveLength(1);
		expect(hibernated[0]!.status).toBe("hibernated");

		// Wake
		const woken = await sprites.wakePreview(preview.id, 100_000);
		expect(woken.status).toBe("active");

		// Destroy
		await sprites.destroyPreview(preview.id);
		expect(sprites.listPreviews("p1")).toHaveLength(0);
		expect(calls.some((c) => c.includes("/hibernate"))).toBe(true);
		expect(calls.some((c) => c.includes("/wake"))).toBe(true);
	});
});

describe("K8sByocAdapter & Helm chart", () => {
	test("renders all K8s manifests with strict MCP kill-switch defaults", () => {
		const k8s = new K8sByocAdapter();
		const manifests = k8s.renderManifests({
			name: "acme",
			image: "ghcr.io/cakebase/cakebase:0.1.0",
			ingressHost: "api.acme.dev",
		});

		expect(manifests.apiDeployment).toContain("--role=api");
		expect(manifests.apiDeployment).toContain('value: "false"');
		expect(manifests.workerDeployment).toContain("--role=worker");
		expect(manifests.adminDeployment).toContain("--role=admin");
		expect(manifests.adminNetworkPolicy).toContain("kind: NetworkPolicy");
		expect(manifests.clamdDeployment).toContain("clamav/clamav");
		expect(manifests.ingress).toContain("api.acme.dev");

		const combined = k8s.renderAllYaml({
			name: "acme",
			image: "ghcr.io/cakebase/cakebase:0.1.0",
			ingressHost: "api.acme.dev",
		});
		expect(combined).toContain("\n---\n");
	});

	test("Helm chart exists and defaults MCP_DEV_ENABLED and MCP_PROD_ENABLED to false", () => {
		const chartDir = resolve(import.meta.dir, "../../../deploy/helm/cakebase");
		const expectedFiles = [
			"Chart.yaml",
			"values.yaml",
			"templates/api.yaml",
			"templates/worker.yaml",
			"templates/admin.yaml",
			"templates/clamd.yaml",
			"templates/ingress.yaml",
		];
		for (const file of expectedFiles) {
			expect(existsSync(resolve(chartDir, file))).toBe(true);
		}

		const chartYaml = readFileSync(resolve(chartDir, "Chart.yaml"), "utf8");
		expect(chartYaml).toContain("apiVersion: v2");
		expect(chartYaml).toContain("name: cakebase");

		const valuesYaml = readFileSync(resolve(chartDir, "values.yaml"), "utf8");
		expect(valuesYaml).toContain('devEnabled: "false"');
		expect(valuesYaml).toContain('prodEnabled: "false"');

		const apiYaml = readFileSync(resolve(chartDir, "templates/api.yaml"), "utf8");
		expect(apiYaml).toContain("MCP_DEV_ENABLED");
		expect(apiYaml).toContain("MCP_PROD_ENABLED");
		expect(apiYaml).toContain('default "false"');
	});
});
