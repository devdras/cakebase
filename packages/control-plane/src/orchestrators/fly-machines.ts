export type DeployEnvironment = "sit" | "uat" | "preprod" | "prod";

export interface FlyMachinesAdapterOptions {
	apiToken: string;
	appName: string;
	baseUrl?: string;
	fetchImpl?: typeof fetch;
}

export interface FlyMachineConfig {
	name?: string;
	region?: string;
	image: string;
	env?: Record<string, string>;
	metadata?: Record<string, string>;
	cpus?: number;
	memoryMb?: number;
	internalPort?: number;
}

export interface FlyMachine {
	id: string;
	name: string;
	state: string;
	region?: string;
	private_ip?: string;
	config?: Record<string, unknown>;
}

export interface FlyBlueGreenDeployInput {
	env: DeployEnvironment;
	image: string;
	region?: string;
	currentBlueMachineId?: string;
	machineEnv?: Record<string, string>;
	checkReadyz: (machine: FlyMachine) => Promise<boolean>;
	switchTraffic: (machine: FlyMachine) => Promise<void>;
	timeoutMs?: number;
}

export interface FlyBlueGreenDeployResult {
	swapped: boolean;
	rolledBack: boolean;
	activeMachineId: string | null;
	greenMachineId: string;
	destroyedMachineId?: string;
	reason?: string;
}

export class FlyMachinesAdapter {
	readonly #apiToken: string;
	readonly #appName: string;
	readonly #baseUrl: string;
	readonly #fetch: typeof fetch;

	constructor(options: FlyMachinesAdapterOptions) {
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

	async createMachine(config: FlyMachineConfig): Promise<FlyMachine> {
		const res = await this.#fetch(
			`${this.#baseUrl}/apps/${this.#appName}/machines`,
			{
				method: "POST",
				headers: this.#headers(),
				body: JSON.stringify({
					name: config.name,
					region: config.region,
					config: {
						image: config.image,
						env: config.env ?? {},
						metadata: config.metadata ?? {},
						guest: {
							cpu_kind: "shared",
							cpus: config.cpus ?? 1,
							memory_mb: config.memoryMb ?? 512,
						},
						services: config.internalPort
							? [
									{
										protocol: "tcp",
										internal_port: config.internalPort,
										ports: [
											{ port: 80, handlers: ["http"] },
											{ port: 443, handlers: ["tls", "http"] },
										],
									},
								]
							: undefined,
					},
				}),
			},
		);
		if (!res.ok) {
			throw new Error(`Fly createMachine failed (${res.status}): ${await res.text()}`);
		}
		return (await res.json()) as FlyMachine;
	}

	async updateMachine(
		machineId: string,
		config: Partial<FlyMachineConfig>,
	): Promise<FlyMachine> {
		const res = await this.#fetch(
			`${this.#baseUrl}/apps/${this.#appName}/machines/${machineId}`,
			{
				method: "POST",
				headers: this.#headers(),
				body: JSON.stringify({
					config: {
						...(config.image ? { image: config.image } : {}),
						...(config.env ? { env: config.env } : {}),
						...(config.metadata ? { metadata: config.metadata } : {}),
					},
				}),
			},
		);
		if (!res.ok) {
			throw new Error(`Fly updateMachine failed (${res.status}): ${await res.text()}`);
		}
		return (await res.json()) as FlyMachine;
	}

	async waitForState(
		machineId: string,
		state: "started" | "stopped" | "destroyed",
		timeoutMs = 30_000,
	): Promise<void> {
		const res = await this.#fetch(
			`${this.#baseUrl}/apps/${this.#appName}/machines/${machineId}/wait?state=${state}&timeout=${Math.ceil(timeoutMs / 1000)}`,
			{
				method: "GET",
				headers: this.#headers(),
			},
		);
		if (!res.ok) {
			throw new Error(`Fly waitForState(${state}) failed (${res.status}): ${await res.text()}`);
		}
	}

	async scale(
		env: DeployEnvironment,
		count: number,
		baseConfig: FlyMachineConfig,
	): Promise<FlyMachine[]> {
		const created: FlyMachine[] = [];
		for (let i = 0; i < count; i++) {
			const machine = await this.createMachine({
				...baseConfig,
				name: baseConfig.name ? `${baseConfig.name}-${env}-${i}` : `${env}-${i}`,
				metadata: {
					...baseConfig.metadata,
					environment: env,
					replica: String(i),
				},
			});
			created.push(machine);
		}
		return created;
	}

	async destroyMachine(machineId: string, force = true): Promise<void> {
		const res = await this.#fetch(
			`${this.#baseUrl}/apps/${this.#appName}/machines/${machineId}?force=${force ? "true" : "false"}`,
			{
				method: "DELETE",
				headers: this.#headers(),
			},
		);
		if (!res.ok && res.status !== 404) {
			throw new Error(`Fly destroyMachine failed (${res.status}): ${await res.text()}`);
		}
	}

	async blueGreenDeploy(
		input: FlyBlueGreenDeployInput,
	): Promise<FlyBlueGreenDeployResult> {
		const green = await this.createMachine({
			name: `${input.env}-green-${crypto.randomUUID().slice(0, 6)}`,
			region: input.region,
			image: input.image,
			env: input.machineEnv,
			metadata: {
				environment: input.env,
				slot: "green",
			},
		});

		try {
			await this.waitForState(green.id, "started", input.timeoutMs);
		} catch (err) {
			await this.destroyMachine(green.id, true);
			return {
				swapped: false,
				rolledBack: true,
				activeMachineId: input.currentBlueMachineId ?? null,
				greenMachineId: green.id,
				destroyedMachineId: green.id,
				reason: err instanceof Error ? err.message : "Green machine failed to start",
			};
		}

		let healthy = false;
		try {
			healthy = await input.checkReadyz(green);
		} catch {
			healthy = false;
		}

		if (!healthy) {
			await this.destroyMachine(green.id, true);
			return {
				swapped: false,
				rolledBack: true,
				activeMachineId: input.currentBlueMachineId ?? null,
				greenMachineId: green.id,
				destroyedMachineId: green.id,
				reason: `Green machine "${green.id}" failed /readyz probe`,
			};
		}

		await input.switchTraffic(green);

		let destroyedMachineId: string | undefined;
		if (input.currentBlueMachineId) {
			await this.destroyMachine(input.currentBlueMachineId, true);
			destroyedMachineId = input.currentBlueMachineId;
		}

		return {
			swapped: true,
			rolledBack: false,
			activeMachineId: green.id,
			greenMachineId: green.id,
			destroyedMachineId,
		};
	}
}
