import { resolve, sep } from "node:path";
import {
	type CakebaseInstance,
	type CollectionSchema,
	createCakebase,
	defineRpc,
	defineWorkflow,
	getRecord,
	insertRecord,
	listRecords,
	updateRecord,
} from "@cakebase/core";
import { z } from "zod";
import {
	type CdnOffloader,
	EphemeralBuildOrchestrator,
	InMemoryCdnOffloader,
	LocalEphemeralMicroVmDriver,
	type MicroVmDriver,
} from "./builder.ts";
import {
	type FrameworkDetectionResult,
	detectFramework,
} from "./framework-detector.ts";
import {
	type DeployEnvironment,
	FlyMachinesAdapter,
} from "./orchestrators/fly-machines.ts";
import { FlySpritesAdapter } from "./orchestrators/fly-sprites.ts";
import { K8sByocAdapter } from "./orchestrators/k8s-byoc.ts";

export const CONTROL_PLANE_COLLECTIONS: CollectionSchema[] = [
	{
		name: "cp_tenants",
		fields: [
			{ name: "name", type: "text", required: true },
			{ name: "slug", type: "text", required: true, unique: true },
			{ name: "plan", type: "text", defaultValue: "free" },
			{ name: "status", type: "text", defaultValue: "active" },
		],
		indexes: [{ name: "idx_cp_tenants_slug", fields: ["slug"], unique: true }],
	},
	{
		name: "cp_projects",
		fields: [
			{ name: "cp_tenant_id", type: "text", required: true },
			{ name: "name", type: "text", required: true },
			{ name: "slug", type: "text", required: true },
			{ name: "repo_url", type: "text" },
			{ name: "framework", type: "text" },
			{ name: "default_branch", type: "text", defaultValue: "main" },
		],
		indexes: [
			{ name: "idx_cp_projects_tenant", fields: ["cp_tenant_id"] },
			{ name: "idx_cp_projects_slug", fields: ["slug"], unique: true },
		],
	},
	{
		name: "cp_environments",
		fields: [
			{ name: "project_id", type: "text", required: true },
			{ name: "name", type: "text", required: true },
			{ name: "branch", type: "text", required: true },
			{ name: "active_deployment_id", type: "text" },
			{ name: "active_url", type: "text" },
			{ name: "status", type: "text", defaultValue: "active" },
		],
		indexes: [
			{
				name: "idx_cp_environments_project_name",
				fields: ["project_id", "name"],
				unique: true,
			},
		],
	},
	{
		name: "cp_builds",
		fields: [
			{ name: "project_id", type: "text", required: true },
			{ name: "branch", type: "text", required: true },
			{ name: "framework", type: "text" },
			{ name: "status", type: "text", required: true },
			{ name: "vm_id", type: "text" },
			{ name: "cdn_url", type: "text" },
			{ name: "error_message", type: "text" },
		],
		indexes: [{ name: "idx_cp_builds_project", fields: ["project_id"] }],
	},
	{
		name: "cp_deployments",
		fields: [
			{ name: "project_id", type: "text", required: true },
			{ name: "environment", type: "text", required: true },
			{ name: "build_id", type: "text", required: true },
			{ name: "target_url", type: "text" },
			{ name: "status", type: "text", required: true },
			{ name: "swapped", type: "boolean", defaultValue: false },
			{ name: "rolled_back", type: "boolean", defaultValue: false },
		],
		indexes: [{ name: "idx_cp_deployments_project", fields: ["project_id"] }],
	},
];

const CP_TENANT_SCOPE = "control-plane";

export interface ControlPlaneOptions {
	dataDir: string;
	masterKey?: string | Uint8Array;
	flyApiToken?: string;
	flyAppName?: string;
	fetchImpl?: typeof fetch;
	microVmDriver?: MicroVmDriver;
	cdnOffloader?: CdnOffloader;
	port?: number;
	hostname?: string;
	customerDataDirs?: string[];
	checkReadyz?: (target: string) => Promise<boolean>;
	switchTraffic?: (target: string) => Promise<void>;
}

export interface ControlPlaneInstance {
	dataDir: string;
	cakebase: CakebaseInstance;
	builder: EphemeralBuildOrchestrator;
	flyMachines: FlyMachinesAdapter | null;
	flySprites: FlySpritesAdapter | null;
	k8s: K8sByocAdapter;
	assertIsolatedFromCustomer(customerDataDir: string): void;
	stop(timeoutMs?: number): Promise<void>;
}

function isSameOrNested(a: string, b: string): boolean {
	const resolvedA = resolve(a);
	const resolvedB = resolve(b);
	if (resolvedA === resolvedB) return true;
	const aPrefix = resolvedA.endsWith(sep) ? resolvedA : `${resolvedA}${sep}`;
	const bPrefix = resolvedB.endsWith(sep) ? resolvedB : `${resolvedB}${sep}`;
	return resolvedA.startsWith(bPrefix) || resolvedB.startsWith(aPrefix);
}

export async function createControlPlane(
	options: ControlPlaneOptions,
): Promise<ControlPlaneInstance> {
	const resolvedControlDir = resolve(options.dataDir);

	const assertIsolatedFromCustomer = (customerDataDir: string): void => {
		const resolvedCustomerDir = resolve(customerDataDir);
		if (isSameOrNested(resolvedControlDir, resolvedCustomerDir)) {
			throw new Error(
				`Control plane dataDir ("${resolvedControlDir}") must be physically isolated from customer dataDir ("${resolvedCustomerDir}")`,
			);
		}
	};

	if (options.customerDataDirs) {
		for (const dir of options.customerDataDirs) {
			assertIsolatedFromCustomer(dir);
		}
	}

	const microVmDriver =
		options.microVmDriver ?? new LocalEphemeralMicroVmDriver();
	const cdnOffloader = options.cdnOffloader ?? new InMemoryCdnOffloader();

	const flyMachines =
		options.flyApiToken && options.flyAppName
			? new FlyMachinesAdapter({
					apiToken: options.flyApiToken,
					appName: options.flyAppName,
					fetchImpl: options.fetchImpl,
				})
			: null;

	const flySprites =
		options.flyApiToken && options.flyAppName
			? new FlySpritesAdapter({
					apiToken: options.flyApiToken,
					appName: options.flyAppName,
					fetchImpl: options.fetchImpl,
				})
			: null;

	const k8s = new K8sByocAdapter();

	// Hold late-bound reference to the dogfooded Cakebase instance for RPC/workflow handlers.
	let cbRef: CakebaseInstance | null = null;
	let builderRef: EphemeralBuildOrchestrator | null = null;

	const getDb = async (branch = "main") => {
		if (!cbRef) {
			throw new Error("Control plane is not initialized yet");
		}
		return cbRef.branches.getConnection(branch);
	};

	const createTenantRpc = defineRpc({
		name: "cp.createTenant",
		description: "Create a managed cloud customer tenant in the control plane",
		input: z.object({
			name: z.string().min(1),
			slug: z.string().min(1),
			plan: z.string().optional(),
		}),
		risk: "write",
		handler: async (input) => {
			const conn = await getDb("main");
			return insertRecord(conn, "cp_tenants", CP_TENANT_SCOPE, {
				name: input.name,
				slug: input.slug,
				plan: input.plan ?? "free",
				status: "active",
			});
		},
	});

	const createProjectRpc = defineRpc({
		name: "cp.createProject",
		description: "Create a project under a control-plane tenant",
		input: z.object({
			cpTenantId: z.string().min(1),
			name: z.string().min(1),
			slug: z.string().min(1),
			repoUrl: z.string().optional(),
			framework: z.string().optional(),
			defaultBranch: z.string().optional(),
		}),
		risk: "write",
		handler: async (input) => {
			const conn = await getDb("main");
			return insertRecord(conn, "cp_projects", CP_TENANT_SCOPE, {
				cp_tenant_id: input.cpTenantId,
				name: input.name,
				slug: input.slug,
				repo_url: input.repoUrl ?? null,
				framework: input.framework ?? null,
				default_branch: input.defaultBranch ?? "main",
			});
		},
	});

	const triggerBuildRpc = defineRpc({
		name: "cp.triggerBuild",
		description: "Run an ephemeral microVM build with build_public-only secrets",
		input: z.object({
			projectId: z.string().min(1),
			branch: z.string().min(1).default("main"),
			projectDir: z.string().optional(),
			framework: z
				.enum(["nitro", "nextjs-standalone", "sveltekit", "vite-spa"])
				.optional(),
			buildCommand: z.string().optional(),
			outputDir: z.string().optional(),
			staticDir: z.string().optional(),
		}),
		risk: "write",
		handler: async (input) => {
			const conn = await getDb("main");
			if (!builderRef) {
				throw new Error("Build orchestrator is not initialized yet");
			}
			const detection: FrameworkDetectionResult | undefined = input.framework
				? {
						framework: input.framework,
						buildCommand: input.buildCommand ?? "bun run build",
						outputDir: input.outputDir ?? "dist",
						staticDir: input.staticDir ?? "dist",
						confidence: "high",
						signals: ["explicit"],
					}
				: undefined;

			const buildRow = await insertRecord(conn, "cp_builds", CP_TENANT_SCOPE, {
				project_id: input.projectId,
				branch: input.branch,
				framework: input.framework ?? null,
				status: "running",
			});
			const buildId = String(buildRow.id);

			try {
				const result = await builderRef.runBuild({
					projectId: input.projectId,
					branch: input.branch,
					projectDir: input.projectDir,
					detection,
					buildId,
				});
				const updated = await updateRecord(
					conn,
					"cp_builds",
					CP_TENANT_SCOPE,
					buildId,
					{
						framework: result.framework.framework,
						status: "succeeded",
						vm_id: result.vmId,
						cdn_url: result.cdn.baseUrl,
					},
				);
				return { build: updated, result };
			} catch (err) {
				await updateRecord(conn, "cp_builds", CP_TENANT_SCOPE, buildId, {
					status: "failed",
					error_message: err instanceof Error ? err.message : String(err),
				});
				throw err;
			}
		},
	});

	const promoteEnvRpc = defineRpc({
		name: "cp.promoteEnv",
		description: "Promote a build to a deployment environment with atomic blue-green swap",
		input: z.object({
			projectId: z.string().min(1),
			environment: z.enum(["sit", "uat", "preprod", "prod"]),
			buildId: z.string().min(1),
			branch: z.string().default("main"),
			targetUrl: z.string().min(1),
		}),
		risk: "write",
		handler: async (input) => {
			const conn = await getDb("main");
			if (!builderRef) {
				throw new Error("Build orchestrator is not initialized yet");
			}

			const existingEnvs = await listRecords(
				conn,
				"cp_environments",
				CP_TENANT_SCOPE,
				{
					filter: { project_id: input.projectId, name: input.environment },
				},
			);
			const existingEnv = existingEnvs[0];
			const currentBlue =
				typeof existingEnv?.active_url === "string"
					? existingEnv.active_url
					: "https://blue.internal";

			const swap = await builderRef.atomicBlueGreenSwap({
				currentBlue,
				greenTarget: input.targetUrl,
				checkReadyz: options.checkReadyz ?? (async () => true),
				switchTraffic: options.switchTraffic ?? (async () => {}),
			});

			const deployment = await insertRecord(
				conn,
				"cp_deployments",
				CP_TENANT_SCOPE,
				{
					project_id: input.projectId,
					environment: input.environment,
					build_id: input.buildId,
					target_url: swap.activeTarget,
					status: swap.swapped ? "active" : "rolled_back",
					swapped: swap.swapped,
					rolled_back: swap.rolledBack,
				},
			);

			if (swap.swapped) {
				if (existingEnv) {
					await updateRecord(
						conn,
						"cp_environments",
						CP_TENANT_SCOPE,
						String(existingEnv.id),
						{
							branch: input.branch,
							active_deployment_id: String(deployment.id),
							active_url: input.targetUrl,
							status: "active",
						},
					);
				} else {
					await insertRecord(conn, "cp_environments", CP_TENANT_SCOPE, {
						project_id: input.projectId,
						name: input.environment,
						branch: input.branch,
						active_deployment_id: String(deployment.id),
						active_url: input.targetUrl,
						status: "active",
					});
				}
			}

			return { deployment, swap };
		},
	});

	interface DeployPipelineInput {
		projectId: string;
		branch: string;
		projectDir?: string;
		environment: DeployEnvironment;
		greenTargetUrl: string;
		currentBlueUrl?: string;
		detection?: FrameworkDetectionResult;
	}

	const deployPipelineWorkflow = defineWorkflow<
		DeployPipelineInput,
		{
			buildId: string;
			framework: FrameworkDetectionResult;
			cdnUrl: string;
			swapped: boolean;
			rolledBack: boolean;
			activeTarget: string;
			deploymentId: string;
		}
	>({
		name: "cp.deployPipeline",
		description: "Durable deploy pipeline: detect -> build -> swap",
		steps: ["detect", "build", "swap"],
		run: async (ctx, step) => {
			const input = ctx.input;

			const detected = await step.run("detect", async () => {
				if (input.detection) return input.detection;
				return detectFramework(input.projectDir ?? process.cwd());
			});

			const built = await step.run("build", async () => {
				const conn = await getDb("main");
				if (!builderRef) {
					throw new Error("Build orchestrator is not initialized yet");
				}
				const buildRow = await insertRecord(conn, "cp_builds", CP_TENANT_SCOPE, {
					project_id: input.projectId,
					branch: input.branch,
					framework: detected.framework,
					status: "running",
				});
				const buildId = String(buildRow.id);
				const res = await builderRef.runBuild({
					projectId: input.projectId,
					branch: input.branch,
					detection: detected,
					buildId,
				});
				await updateRecord(conn, "cp_builds", CP_TENANT_SCOPE, buildId, {
					status: "succeeded",
					vm_id: res.vmId,
					cdn_url: res.cdn.baseUrl,
				});
				return { buildId, cdnUrl: res.cdn.baseUrl, vmId: res.vmId };
			});

			const swapped = await step.run("swap", async () => {
				const conn = await getDb("main");
				if (!builderRef) {
					throw new Error("Build orchestrator is not initialized yet");
				}
				const swap = await builderRef.atomicBlueGreenSwap({
					currentBlue: input.currentBlueUrl ?? "https://blue.internal",
					greenTarget: input.greenTargetUrl,
					checkReadyz: options.checkReadyz ?? (async () => true),
					switchTraffic: options.switchTraffic ?? (async () => {}),
				});

				const deployment = await insertRecord(
					conn,
					"cp_deployments",
					CP_TENANT_SCOPE,
					{
						project_id: input.projectId,
						environment: input.environment,
						build_id: built.buildId,
						target_url: swap.activeTarget,
						status: swap.swapped ? "active" : "rolled_back",
						swapped: swap.swapped,
						rolled_back: swap.rolledBack,
					},
				);

				if (swap.swapped) {
					const existing = await listRecords(
						conn,
						"cp_environments",
						CP_TENANT_SCOPE,
						{
							filter: {
								project_id: input.projectId,
								name: input.environment,
							},
						},
					);
					if (existing[0]) {
						await updateRecord(
							conn,
							"cp_environments",
							CP_TENANT_SCOPE,
							String(existing[0].id),
							{
								branch: input.branch,
								active_deployment_id: String(deployment.id),
								active_url: swap.activeTarget,
								status: "active",
							},
						);
					} else {
						await insertRecord(conn, "cp_environments", CP_TENANT_SCOPE, {
							project_id: input.projectId,
							name: input.environment,
							branch: input.branch,
							active_deployment_id: String(deployment.id),
							active_url: swap.activeTarget,
							status: "active",
						});
					}
				}

				const verified = await getRecord(
					conn,
					"cp_deployments",
					CP_TENANT_SCOPE,
					String(deployment.id),
				);
				return {
					swapped: swap.swapped,
					rolledBack: swap.rolledBack,
					activeTarget: swap.activeTarget,
					deploymentId: String(verified?.id ?? deployment.id),
				};
			});

			return {
				buildId: built.buildId,
				framework: detected,
				cdnUrl: built.cdnUrl,
				swapped: swapped.swapped,
				rolledBack: swapped.rolledBack,
				activeTarget: swapped.activeTarget,
				deploymentId: swapped.deploymentId,
			};
		},
	});

	const cakebase = await createCakebase({
		dataDir: resolvedControlDir,
		projectId: "cakebase-control-plane",
		dialect: "sqlite",
		masterKey: options.masterKey,
		port: options.port ?? 0,
		hostname: options.hostname ?? "127.0.0.1",
		collections: CONTROL_PLANE_COLLECTIONS,
		rpcs: [createTenantRpc, createProjectRpc, triggerBuildRpc, promoteEnvRpc],
		workflows: [deployPipelineWorkflow],
	});

	cbRef = cakebase;
	const builder = new EphemeralBuildOrchestrator({
		driver: microVmDriver,
		cdn: cdnOffloader,
		secretsVault: cakebase.secrets,
	});
	builderRef = builder;

	return {
		dataDir: resolvedControlDir,
		cakebase,
		builder,
		flyMachines,
		flySprites,
		k8s,
		assertIsolatedFromCustomer,
		stop: (timeoutMs?: number) => cakebase.stop(timeoutMs),
	};
}
