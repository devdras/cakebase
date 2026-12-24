import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { listRecords } from "@cakebase/core";
import { generateMasterKey } from "@cakebase/secrets";
import {
	InMemoryCdnOffloader,
	LocalEphemeralMicroVmDriver,
} from "../src/builder.ts";
import { createControlPlane, type ControlPlaneInstance } from "../src/control-plane.ts";

const tempDirs: string[] = [];
const instances: ControlPlaneInstance[] = [];

function makeDir(prefix: string): string {
	const dir = mkdtempSync(join(tmpdir(), prefix));
	tempDirs.push(dir);
	return dir;
}

afterEach(async () => {
	while (instances.length > 0) {
		await instances.pop()!.stop();
	}
	while (tempDirs.length > 0) {
		rmSync(tempDirs.pop()!, { recursive: true, force: true });
	}
});

describe("createControlPlane (dogfooded on createCakebase)", () => {
	test("enforces physical isolation from customer dataDirs", async () => {
		const cpDir = makeDir("cb-cp-iso-");
		const nestedCustomerDir = join(cpDir, "customer-1");
		const otherCustomerDir = makeDir("cb-cust-iso-");

		await expect(
			createControlPlane({
				dataDir: cpDir,
				masterKey: generateMasterKey(),
				customerDataDirs: [cpDir],
			}),
		).rejects.toThrow(/physically isolated/);

		const cp = await createControlPlane({
			dataDir: cpDir,
			masterKey: generateMasterKey(),
			customerDataDirs: [otherCustomerDir],
		});
		instances.push(cp);

		expect(() => cp.assertIsolatedFromCustomer(cpDir)).toThrow(/physically isolated/);
		expect(() => cp.assertIsolatedFromCustomer(nestedCustomerDir)).toThrow(
			/physically isolated/,
		);
		expect(() => cp.assertIsolatedFromCustomer(otherCustomerDir)).not.toThrow();
	});

	test("runs tenant, project, build, and promoteEnv RPCs with build_public-only secret isolation", async () => {
		const cpDir = makeDir("cb-cp-rpc-");
		const driver = new LocalEphemeralMicroVmDriver();
		const cdn = new InMemoryCdnOffloader("https://cdn.cloud.test");

		const cp = await createControlPlane({
			dataDir: cpDir,
			masterKey: generateMasterKey(),
			microVmDriver: driver,
			cdnOffloader: cdn,
			checkReadyz: async () => true,
		});
		instances.push(cp);

		const tenant = (await cp.cakebase.rpc.invokeRpc(
			"cp.createTenant",
			{ name: "Acme Corp", slug: "acme", plan: "pro" },
			{ tenantId: "control-plane", branch: "main" },
		)) as Record<string, unknown>;
		expect(tenant.slug).toBe("acme");

		const project = (await cp.cakebase.rpc.invokeRpc(
			"cp.createProject",
			{
				cpTenantId: String(tenant.id),
				name: "Web App",
				slug: "web-app",
			},
			{ tenantId: "control-plane", branch: "main" },
		)) as Record<string, unknown>;
		const projectId = String(project.id);

		await cp.cakebase.secrets.setSecret({
			projectId,
			branch: "main",
			key: "VITE_APP_NAME",
			value: "AcmeWeb",
			scope: "build_public",
		});
		await cp.cakebase.secrets.setSecret({
			projectId,
			branch: "main",
			key: "STRIPE_SECRET_KEY",
			value: "sk_live_do_not_leak",
			scope: "runtime_secret",
		});

		const buildRes = (await cp.cakebase.rpc.invokeRpc(
			"cp.triggerBuild",
			{
				projectId,
				branch: "main",
				framework: "vite-spa",
			},
			{ tenantId: "control-plane", branch: "main" },
		)) as { build: Record<string, unknown>; result: { vmId: string } };
		expect(buildRes.build.status).toBe("succeeded");

		const vm = driver.vms.get(buildRes.result.vmId)!;
		expect(vm.destroyed).toBe(true);
		expect(vm.env.VITE_APP_NAME).toBe("AcmeWeb");
		expect(vm.env.STRIPE_SECRET_KEY).toBeUndefined();

		const promo = (await cp.cakebase.rpc.invokeRpc(
			"cp.promoteEnv",
			{
				projectId,
				environment: "prod",
				buildId: String(buildRes.build.id),
				branch: "main",
				targetUrl: "https://green.acme.cloud",
			},
			{ tenantId: "control-plane", branch: "main" },
		)) as {
			deployment: Record<string, unknown>;
			swap: { swapped: boolean; activeTarget: string };
		};
		expect(promo.swap.swapped).toBe(true);
		expect(promo.swap.activeTarget).toBe("https://green.acme.cloud");

		const conn = await cp.cakebase.branches.getConnection("main");
		const envs = await listRecords(conn, "cp_environments", "control-plane", {
			filter: { project_id: projectId, name: "prod" },
		});
		expect(envs).toHaveLength(1);
		expect(envs[0]!.active_url).toBe("https://green.acme.cloud");
	});

	test("executes durable cp.deployPipeline workflow (detect -> build -> swap)", async () => {
		const cpDir = makeDir("cb-cp-wf-");
		const driver = new LocalEphemeralMicroVmDriver();
		const cdn = new InMemoryCdnOffloader("https://cdn.cloud.test");

		const cp = await createControlPlane({
			dataDir: cpDir,
			masterKey: generateMasterKey(),
			microVmDriver: driver,
			cdnOffloader: cdn,
			checkReadyz: async () => true,
		});
		instances.push(cp);

		const triggered = await cp.cakebase.workflows.trigger(
			"cp.deployPipeline",
			{
				projectId: "proj-wf-1",
				branch: "main",
				environment: "sit",
				greenTargetUrl: "https://sit-green.acme.cloud",
				detection: {
					framework: "nitro",
					buildCommand: "bun run build",
					outputDir: ".output",
					staticDir: ".output/public",
					confidence: "high",
					signals: ["explicit"],
				},
			},
			{ branch: "main", tenantId: "control-plane" },
		);

		await cp.cakebase.workflows.tick();
		const run = await cp.cakebase.workflows.getRun(triggered.id);
		expect(run).not.toBeNull();
		expect(run!.status).toBe("completed");
		const output = run!.output as {
			buildId: string;
			swapped: boolean;
			rolledBack: boolean;
			activeTarget: string;
			framework: { framework: string };
		};
		expect(output.framework.framework).toBe("nitro");
		expect(output.swapped).toBe(true);
		expect(output.rolledBack).toBe(false);
		expect(output.activeTarget).toBe("https://sit-green.acme.cloud");
	});
});
