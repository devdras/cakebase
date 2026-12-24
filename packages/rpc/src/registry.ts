import {
	type RpcContext,
	type RpcDefinition,
	type RpcDescriptor,
	RpcNotFoundError,
	RpcTimeoutError,
	RpcValidationError,
	type RpcWorkflowDefinition,
} from "./types.ts";

async function runInWorkerSandbox(
	workerModule: string,
	input: unknown,
	ctx: Omit<RpcContext, "signal">,
	timeoutMs: number,
	signal: AbortSignal,
): Promise<unknown> {
	return new Promise((resolve, reject) => {
		const worker = new Worker(workerModule, { type: "module" });
		let settled = false;

		const cleanup = () => {
			signal.removeEventListener("abort", onAbort);
			worker.terminate();
		};

		const onAbort = () => {
			if (settled) return;
			settled = true;
			cleanup();
			reject(new Error(`Worker RPC aborted after ${timeoutMs}ms`));
		};

		signal.addEventListener("abort", onAbort, { once: true });

		worker.onmessage = (event: MessageEvent) => {
			if (settled) return;
			settled = true;
			cleanup();
			const data = event.data as { ok: boolean; result?: unknown; error?: string };
			if (data && data.ok) {
				resolve(data.result);
			} else {
				reject(new Error(data?.error ?? "Worker RPC failed"));
			}
		};

		worker.onerror = (event: ErrorEvent) => {
			if (settled) return;
			settled = true;
			cleanup();
			reject(new Error(event.message || "Worker execution error"));
		};

		worker.postMessage({ input, ctx });
	});
}

export class RpcRegistry {
	private readonly rpcs = new Map<string, RpcDefinition>();
	private readonly workflows = new Map<string, RpcWorkflowDefinition>();

	registerRpc(def: RpcDefinition): this {
		this.rpcs.set(def.name, def);
		return this;
	}

	registerWorkflow(def: RpcWorkflowDefinition): this {
		this.workflows.set(def.name, def);
		return this;
	}

	getRpc(name: string): RpcDefinition | undefined {
		return this.rpcs.get(name);
	}

	getWorkflow(name: string): RpcWorkflowDefinition | undefined {
		return this.workflows.get(name);
	}

	listRpcs(): RpcDefinition[] {
		return [...this.rpcs.values()];
	}

	listRpcDescriptors(): RpcDescriptor[] {
		return [...this.rpcs.values()].map((def) => ({
			name: def.name,
			description: def.description,
			risk: def.risk,
			mcpExpose: def.mcpExpose,
			timeoutMs: def.timeoutMs,
			worker: def.worker,
		}));
	}

	listWorkflows(): RpcWorkflowDefinition[] {
		return [...this.workflows.values()];
	}

	async invokeRpc<TOutput = unknown>(
		name: string,
		rawInput: unknown,
		ctx: RpcContext,
	): Promise<TOutput> {
		const def = this.rpcs.get(name);
		if (!def) {
			throw new RpcNotFoundError(name);
		}

		const parsedInput = def.input.safeParse(rawInput);
		if (!parsedInput.success) {
			throw new RpcValidationError("input", name, parsedInput.error.issues);
		}

		const controller = new AbortController();
		const externalSignal = ctx.signal;
		const onExternalAbort = () => controller.abort(externalSignal?.reason);
		if (externalSignal) {
			if (externalSignal.aborted) {
				controller.abort(externalSignal.reason);
			} else {
				externalSignal.addEventListener("abort", onExternalAbort, { once: true });
			}
		}

		const timeoutMs = Math.max(1, def.timeoutMs);
		let timer: ReturnType<typeof setTimeout> | undefined;

		const timeoutPromise = new Promise<never>((_resolve, reject) => {
			timer = setTimeout(() => {
				controller.abort();
				reject(new RpcTimeoutError(name, timeoutMs));
			}, timeoutMs);
		});

		const execCtx: RpcContext = {
			...ctx,
			signal: controller.signal,
		};

		const executionPromise =
			def.worker && def.workerModule
				? runInWorkerSandbox(
						def.workerModule,
						parsedInput.data,
						{
							tenantId: execCtx.tenantId,
							branch: execCtx.branch,
							requestId: execCtx.requestId,
							actorId: execCtx.actorId,
							metadata: execCtx.metadata,
						},
						timeoutMs,
						controller.signal,
					)
				: Promise.resolve().then(() => def.handler(parsedInput.data, execCtx));

		let rawResult: unknown;
		try {
			rawResult = await Promise.race([executionPromise, timeoutPromise]);
		} finally {
			if (timer) clearTimeout(timer);
			if (externalSignal) {
				externalSignal.removeEventListener("abort", onExternalAbort);
			}
		}

		if (def.output) {
			const parsedOutput = def.output.safeParse(rawResult);
			if (!parsedOutput.success) {
				throw new RpcValidationError("output", name, parsedOutput.error.issues);
			}
			return parsedOutput.data as TOutput;
		}

		return rawResult as TOutput;
	}
}
