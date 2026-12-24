import type { SecretsVault } from "@cakebase/secrets";
import type { FrameworkDetectionResult } from "./framework-detector.ts";
import { detectFramework } from "./framework-detector.ts";

export interface MicroVmSpec {
	projectId: string;
	branch: string;
	image?: string;
	cpuCount?: number;
	memoryMb?: number;
	timeoutMs?: number;
	metadata?: Record<string, string>;
}

export interface MicroVmHandle {
	vmId: string;
	createdAt: string;
	metadata?: Record<string, string>;
}

export interface MicroVmExecResult {
	exitCode: number;
	stdout: string;
	stderr: string;
}

export interface BuildArtifactFile {
	path: string;
	content: Uint8Array;
	contentType?: string;
}

export interface CollectedArtifacts {
	outputDir: string;
	staticDir: string;
	files: BuildArtifactFile[];
	staticFiles: BuildArtifactFile[];
}

export interface MicroVmDriver {
	createVm(spec: MicroVmSpec): Promise<MicroVmHandle>;
	exec(
		vmId: string,
		cmd: string,
		env: Record<string, string>,
	): Promise<MicroVmExecResult>;
	collectArtifacts(
		vmId: string,
		outputDir: string,
		staticDir: string,
	): Promise<CollectedArtifacts>;
	destroyVm(vmId: string): Promise<void>;
}

export interface LocalMicroVmRecord {
	vmId: string;
	spec: MicroVmSpec;
	env: Record<string, string>;
	commands: string[];
	destroyed: boolean;
	createdAt: string;
	destroyedAt?: string;
}

export interface LocalEphemeralMicroVmDriverOptions {
	onExec?: (
		cmd: string,
		env: Record<string, string>,
		vmId: string,
	) => Promise<MicroVmExecResult> | MicroVmExecResult;
	staticFiles?: BuildArtifactFile[];
	serverFiles?: BuildArtifactFile[];
}

export class LocalEphemeralMicroVmDriver implements MicroVmDriver {
	readonly vms = new Map<string, LocalMicroVmRecord>();
	readonly #onExec?: LocalEphemeralMicroVmDriverOptions["onExec"];
	readonly #staticFiles: BuildArtifactFile[];
	readonly #serverFiles: BuildArtifactFile[];

	constructor(options: LocalEphemeralMicroVmDriverOptions = {}) {
		this.#onExec = options.onExec;
		this.#staticFiles = options.staticFiles ?? [
			{
				path: "assets/app.js",
				content: new TextEncoder().encode("console.log('cakebase build');"),
				contentType: "application/javascript",
			},
		];
		this.#serverFiles = options.serverFiles ?? [
			{
				path: "server/index.mjs",
				content: new TextEncoder().encode("export default {};"),
				contentType: "application/javascript",
			},
		];
	}

	async createVm(spec: MicroVmSpec): Promise<MicroVmHandle> {
		const vmId = `local-vm-${crypto.randomUUID().slice(0, 8)}`;
		const createdAt = new Date().toISOString();
		this.vms.set(vmId, {
			vmId,
			spec,
			env: {},
			commands: [],
			destroyed: false,
			createdAt,
		});
		return { vmId, createdAt, metadata: spec.metadata };
	}

	async exec(
		vmId: string,
		cmd: string,
		env: Record<string, string>,
	): Promise<MicroVmExecResult> {
		const record = this.vms.get(vmId);
		if (!record) {
			throw new Error(`MicroVM "${vmId}" does not exist`);
		}
		if (record.destroyed) {
			throw new Error(`MicroVM "${vmId}" has already been destroyed`);
		}
		record.commands.push(cmd);
		// Store a shallow snapshot of exact env passed to the VM
		record.env = { ...env };
		if (this.#onExec) {
			return this.#onExec(cmd, { ...env }, vmId);
		}
		return {
			exitCode: 0,
			stdout: `ok: ${cmd}`,
			stderr: "",
		};
	}

	async collectArtifacts(
		vmId: string,
		outputDir: string,
		staticDir: string,
	): Promise<CollectedArtifacts> {
		const record = this.vms.get(vmId);
		if (!record || record.destroyed) {
			throw new Error(`Cannot collect artifacts from unavailable MicroVM "${vmId}"`);
		}
		return {
			outputDir,
			staticDir,
			files: this.#serverFiles.map((f) => ({ ...f })),
			staticFiles: this.#staticFiles.map((f) => ({ ...f })),
		};
	}

	async destroyVm(vmId: string): Promise<void> {
		const record = this.vms.get(vmId);
		if (!record) return;
		record.destroyed = true;
		record.destroyedAt = new Date().toISOString();
	}
}

export interface FlyMicroVmDriverOptions {
	apiToken: string;
	appName: string;
	baseUrl?: string;
	fetchImpl?: typeof fetch;
}

export class FlyMicroVmDriver implements MicroVmDriver {
	readonly #apiToken: string;
	readonly #appName: string;
	readonly #baseUrl: string;
	readonly #fetch: typeof fetch;

	constructor(options: FlyMicroVmDriverOptions) {
		this.#apiToken = options.apiToken;
		this.#appName = options.appName;
		this.#baseUrl = (options.baseUrl ?? "https://api.machines.dev/v1").replace(
			/\/+$/,
			"",
		);
		this.#fetch = options.fetchImpl ?? fetch;
	}

	#headers(): Record<string, string> {
		return {
			Authorization: `Bearer ${this.#apiToken}`,
			"Content-Type": "application/json",
		};
	}

	async createVm(spec: MicroVmSpec): Promise<MicroVmHandle> {
		const res = await this.#fetch(`${this.#baseUrl}/apps/${this.#appName}/machines`, {
			method: "POST",
			headers: this.#headers(),
			body: JSON.stringify({
				config: {
					image: spec.image ?? "oven/bun:1.4.5",
					auto_destroy: true,
					guest: {
						cpu_kind: "shared",
						cpus: spec.cpuCount ?? 2,
						memory_mb: spec.memoryMb ?? 2048,
					},
					metadata: {
						project_id: spec.projectId,
						branch: spec.branch,
						...spec.metadata,
					},
				},
			}),
		});
		if (!res.ok) {
			throw new Error(`Fly createVm failed (${res.status}): ${await res.text()}`);
		}
		const data = (await res.json()) as { id: string; created_at?: string };
		return {
			vmId: data.id,
			createdAt: data.created_at ?? new Date().toISOString(),
			metadata: spec.metadata,
		};
	}

	async exec(
		vmId: string,
		cmd: string,
		env: Record<string, string>,
	): Promise<MicroVmExecResult> {
		const envPrefix = Object.entries(env)
			.map(([k, v]) => `${k}=${JSON.stringify(v)}`)
			.join(" ");
		const fullCmd = envPrefix ? `${envPrefix} ${cmd}` : cmd;
		const res = await this.#fetch(
			`${this.#baseUrl}/apps/${this.#appName}/machines/${vmId}/exec`,
			{
				method: "POST",
				headers: this.#headers(),
				body: JSON.stringify({ command: ["sh", "-lc", fullCmd] }),
			},
		);
		if (!res.ok) {
			throw new Error(`Fly exec failed (${res.status}): ${await res.text()}`);
		}
		const data = (await res.json()) as {
			exit_code: number;
			stdout?: string;
			stderr?: string;
		};
		return {
			exitCode: data.exit_code,
			stdout: data.stdout ?? "",
			stderr: data.stderr ?? "",
		};
	}

	async collectArtifacts(
		_vmId: string,
		outputDir: string,
		staticDir: string,
	): Promise<CollectedArtifacts> {
		return {
			outputDir,
			staticDir,
			files: [],
			staticFiles: [],
		};
	}

	async destroyVm(vmId: string): Promise<void> {
		const res = await this.#fetch(
			`${this.#baseUrl}/apps/${this.#appName}/machines/${vmId}?force=true`,
			{
				method: "DELETE",
				headers: this.#headers(),
			},
		);
		if (!res.ok && res.status !== 404) {
			throw new Error(`Fly destroyVm failed (${res.status}): ${await res.text()}`);
		}
	}
}

export interface CdnOffloadResult {
	prefix: string;
	uploadedKeys: string[];
	baseUrl: string;
}

export interface CdnOffloader {
	offload(
		prefix: string,
		files: BuildArtifactFile[],
	): Promise<CdnOffloadResult>;
}

export class InMemoryCdnOffloader implements CdnOffloader {
	readonly objects = new Map<string, { content: Uint8Array; contentType?: string }>();
	readonly #baseUrl: string;

	constructor(baseUrl = "https://cdn.cakebase.local") {
		this.#baseUrl = baseUrl.replace(/\/+$/, "");
	}

	async offload(
		prefix: string,
		files: BuildArtifactFile[],
	): Promise<CdnOffloadResult> {
		const cleanPrefix = prefix.replace(/^\/+|\/+$/g, "");
		const uploadedKeys: string[] = [];
		for (const file of files) {
			const cleanPath = file.path.replace(/^\/+/, "");
			const key = `${cleanPrefix}/${cleanPath}`;
			this.objects.set(key, {
				content: file.content,
				contentType: file.contentType,
			});
			uploadedKeys.push(key);
		}
		return {
			prefix: cleanPrefix,
			uploadedKeys,
			baseUrl: `${this.#baseUrl}/${cleanPrefix}`,
		};
	}
}

export interface S3CdnOffloaderOptions {
	bucket: string;
	endpoint?: string;
	region?: string;
	accessKeyId?: string;
	secretAccessKey?: string;
	publicBaseUrl?: string;
}

export class S3CdnOffloader implements CdnOffloader {
	readonly #client: Bun.S3Client;
	readonly #publicBaseUrl: string;

	constructor(options: S3CdnOffloaderOptions) {
		this.#client = new Bun.S3Client({
			bucket: options.bucket,
			endpoint: options.endpoint,
			region: options.region,
			accessKeyId: options.accessKeyId,
			secretAccessKey: options.secretAccessKey,
		});
		this.#publicBaseUrl = (
			options.publicBaseUrl ??
			options.endpoint ??
			`https://${options.bucket}.s3.amazonaws.com`
		).replace(/\/+$/, "");
	}

	async offload(
		prefix: string,
		files: BuildArtifactFile[],
	): Promise<CdnOffloadResult> {
		const cleanPrefix = prefix.replace(/^\/+|\/+$/g, "");
		const uploadedKeys: string[] = [];
		for (const file of files) {
			const cleanPath = file.path.replace(/^\/+/, "");
			const key = `${cleanPrefix}/${cleanPath}`;
			const s3File = this.#client.file(key);
			await s3File.write(file.content, {
				type: file.contentType ?? "application/octet-stream",
			});
			uploadedKeys.push(key);
		}
		return {
			prefix: cleanPrefix,
			uploadedKeys,
			baseUrl: `${this.#publicBaseUrl}/${cleanPrefix}`,
		};
	}
}

export interface EphemeralBuildInput {
	projectId: string;
	branch: string;
	projectDir?: string;
	detection?: FrameworkDetectionResult;
	buildId?: string;
	extraPublicEnv?: Record<string, string>;
}

export interface EphemeralBuildResult {
	buildId: string;
	vmId: string;
	framework: FrameworkDetectionResult;
	cdn: CdnOffloadResult;
	artifacts: CollectedArtifacts;
	execResult: MicroVmExecResult;
	destroyed: boolean;
}

export interface BlueGreenSwapOptions {
	currentBlue: string;
	greenTarget: string;
	checkReadyz?: (target: string) => Promise<boolean>;
	switchTraffic: (target: string) => Promise<void>;
	fetchImpl?: typeof fetch;
}

export interface BlueGreenSwapResult {
	swapped: boolean;
	rolledBack: boolean;
	activeTarget: string;
	reason?: string;
}

export class EphemeralBuildOrchestrator {
	readonly #driver: MicroVmDriver;
	readonly #cdn: CdnOffloader;
	readonly #secretsVault: SecretsVault;

	constructor(options: {
		driver: MicroVmDriver;
		cdn: CdnOffloader;
		secretsVault: SecretsVault;
	}) {
		this.#driver = options.driver;
		this.#cdn = options.cdn;
		this.#secretsVault = options.secretsVault;
	}

	async runBuild(input: EphemeralBuildInput): Promise<EphemeralBuildResult> {
		const buildId = input.buildId ?? `bld-${crypto.randomUUID().slice(0, 12)}`;
		const framework =
			input.detection ??
			detectFramework(input.projectDir ?? process.cwd());

		// Strictly export ONLY `build_public` secrets into the ephemeral build VM.
		// `runtime_secret` values MUST NEVER enter the microVM build environment.
		const publicSecretsEnv = await this.#secretsVault.exportSafeEnv({
			projectId: input.projectId,
			branch: input.branch,
			allowedScopes: ["build_public"],
		});

		const buildEnv: Record<string, string> = {
			...input.extraPublicEnv,
			...publicSecretsEnv,
			CAKEBASE_BUILD_ID: buildId,
			CAKEBASE_PROJECT_ID: input.projectId,
			CAKEBASE_BRANCH: input.branch,
			CAKEBASE_FRAMEWORK: framework.framework,
		};

		const vm = await this.#driver.createVm({
			projectId: input.projectId,
			branch: input.branch,
			metadata: {
				buildId,
				framework: framework.framework,
			},
		});

		let destroyed = false;
		try {
			const execResult = await this.#driver.exec(
				vm.vmId,
				framework.buildCommand,
				buildEnv,
			);
			if (execResult.exitCode !== 0) {
				throw new Error(
					`Build failed in microVM "${vm.vmId}" with exit code ${execResult.exitCode}: ${execResult.stderr || execResult.stdout}`,
				);
			}

			const artifacts = await this.#driver.collectArtifacts(
				vm.vmId,
				framework.outputDir,
				framework.staticDir,
			);

			const cdnPrefix = `${input.projectId}/${input.branch}/${buildId}`;
			const cdn = await this.#cdn.offload(cdnPrefix, artifacts.staticFiles);

			return {
				buildId,
				vmId: vm.vmId,
				framework,
				cdn,
				artifacts,
				execResult,
				destroyed: true,
			};
		} finally {
			await this.#driver.destroyVm(vm.vmId);
			destroyed = true;
			void destroyed;
		}
	}

	async atomicBlueGreenSwap(
		options: BlueGreenSwapOptions,
	): Promise<BlueGreenSwapResult> {
		const fetchImpl = options.fetchImpl ?? fetch;
		const checkReadyz =
			options.checkReadyz ??
			(async (target: string) => {
				try {
					const url = `${target.replace(/\/+$/, "")}/readyz`;
					const res = await fetchImpl(url);
					return res.status === 200;
				} catch {
					return false;
				}
			});

		let healthy = false;
		try {
			healthy = await checkReadyz(options.greenTarget);
		} catch {
			healthy = false;
		}

		if (!healthy) {
			return {
				swapped: false,
				rolledBack: true,
				activeTarget: options.currentBlue,
				reason: `Green target "${options.greenTarget}" failed /readyz check`,
			};
		}

		await options.switchTraffic(options.greenTarget);
		return {
			swapped: true,
			rolledBack: false,
			activeTarget: options.greenTarget,
		};
	}
}
