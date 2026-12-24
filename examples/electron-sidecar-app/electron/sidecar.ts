import { type ChildProcess, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export interface SidecarReadyPayload {
	cakebaseReady: true;
	url: string;
	port: number;
}

export interface CakebaseSidecarOptions {
	/** Compiled AOT binary path used in packaged Electron builds (`extraResources`). */
	binaryPath?: string;
	/** Run `bun run src/backend-entry.ts` instead of a compiled binary. */
	devMode?: boolean;
	/** Working directory when spawning the dev sidecar. */
	cwd?: string;
	/** Override entry script path in dev mode (defaults to `src/backend-entry.ts`). */
	entryScript?: string;
	/** Explicit Bun executable path in dev mode (defaults to `"bun"`). */
	bunPath?: string;
	/** Directory for SQLite databases and encrypted secrets vault. */
	dataDir?: string;
	/** Master key for Cakebase SecretsVault (decrypted via Electron `safeStorage`). */
	masterKey?: string;
	/** Port to bind on `127.0.0.1` (`0` picks an ephemeral port). */
	port?: number;
	/** Access mode passed to the sidecar (defaults to `"proxy_only"`). */
	accessMode?: "proxy_only" | "direct";
	/** Override the per-launch random 32-byte hex secret. */
	proxySecret?: string;
	/** Timeout waiting for the readiness JSON line and `/healthz`. */
	readyTimeoutMs?: number;
}

export interface SidecarTargetInfo {
	url: string;
	isRemote: boolean;
}

const DEFAULT_READY_TIMEOUT_MS = 15_000;

function defaultProjectRoot(): string {
	const thisDir = dirname(fileURLToPath(import.meta.url));
	return resolve(thisDir, "..");
}

function tryParseReadyLine(line: string): SidecarReadyPayload | null {
	const trimmed = line.trim();
	if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) {
		return null;
	}
	try {
		const parsed = JSON.parse(trimmed) as Partial<SidecarReadyPayload>;
		if (
			parsed.cakebaseReady === true &&
			typeof parsed.url === "string" &&
			typeof parsed.port === "number" &&
			Number.isFinite(parsed.port)
		) {
			return {
				cakebaseReady: true,
				url: parsed.url,
				port: parsed.port,
			};
		}
	} catch {
		// Ignore non-JSON log lines.
	}
	return null;
}

/**
 * Node.js + Bun compatible process manager for a local Cakebase sidecar binary.
 * Uses only `node:child_process` and `node:crypto` so Electron's Main process
 * can import it verbatim with zero native addons.
 */
export class CakebaseSidecarManager {
	private readonly opts: CakebaseSidecarOptions;
	private readonly _proxySecret: string;
	private child: ChildProcess | null = null;
	private localUrl: string | null = null;
	private localPort: number | null = null;
	private activeUrl: string | null = null;
	private activeSecret: string;
	private isRemote = false;

	constructor(opts: CakebaseSidecarOptions = {}) {
		this.opts = opts;
		this._proxySecret = opts.proxySecret ?? randomBytes(32).toString("hex");
		this.activeSecret = this._proxySecret;
	}

	get url(): string | null {
		return this.activeUrl ?? this.localUrl;
	}

	get localSidecarUrl(): string | null {
		return this.localUrl;
	}

	get port(): number | null {
		return this.localPort;
	}

	get proxySecret(): string {
		return this._proxySecret;
	}

	get target(): SidecarTargetInfo | null {
		const currentUrl = this.url;
		if (!currentUrl) return null;
		return {
			url: currentUrl,
			isRemote: this.isRemote,
		};
	}

	async start(): Promise<SidecarReadyPayload> {
		if (this.child && this.localUrl && this.localPort !== null) {
			return {
				cakebaseReady: true,
				url: this.localUrl,
				port: this.localPort,
			};
		}

		const cwd = this.opts.cwd ?? defaultProjectRoot();
		const useDevMode = this.opts.devMode ?? !this.opts.binaryPath;
		const cmd = useDevMode ? (this.opts.bunPath ?? "bun") : this.opts.binaryPath!;
		const args = useDevMode
			? ["run", this.opts.entryScript ?? resolve(cwd, "src/backend-entry.ts")]
			: [];

		const env: NodeJS.ProcessEnv = {
			...process.env,
			PORT: String(this.opts.port ?? 0),
			HOST: "127.0.0.1",
			ACCESS_MODE: this.opts.accessMode ?? "proxy_only",
			CAKEBASE_PROXY_SECRET: this._proxySecret,
		};

		if (this.opts.dataDir) {
			env.CAKEBASE_DATA_DIR = this.opts.dataDir;
		}
		if (this.opts.masterKey) {
			env.CAKEBASE_MASTER_KEY = this.opts.masterKey;
		}

		const child = spawn(cmd, args, {
			cwd,
			env,
			stdio: ["ignore", "pipe", "pipe"],
		});
		this.child = child;

		const readyTimeoutMs = this.opts.readyTimeoutMs ?? DEFAULT_READY_TIMEOUT_MS;
		let stdoutBuffer = "";
		let stderrBuffer = "";

		const ready = await new Promise<SidecarReadyPayload>((resolveReady, rejectReady) => {
			let settled = false;

			const timer = setTimeout(() => {
				if (settled) return;
				settled = true;
				rejectReady(
					new Error(
						`Timed out after ${readyTimeoutMs}ms waiting for Cakebase sidecar ready line.\nstderr:\n${stderrBuffer}`,
					),
				);
			}, readyTimeoutMs);

			const cleanup = () => {
				clearTimeout(timer);
				child.stdout?.off("data", onStdout);
				child.stderr?.off("data", onStderr);
				child.off("error", onError);
				child.off("exit", onExit);
			};

			const onStdout = (chunk: Buffer | string) => {
				stdoutBuffer += chunk.toString();
				let newlineIdx = stdoutBuffer.indexOf("\n");
				while (newlineIdx !== -1) {
					const line = stdoutBuffer.slice(0, newlineIdx);
					stdoutBuffer = stdoutBuffer.slice(newlineIdx + 1);
					const parsed = tryParseReadyLine(line);
					if (parsed) {
						if (!settled) {
							settled = true;
							cleanup();
							resolveReady(parsed);
						}
						return;
					}
					newlineIdx = stdoutBuffer.indexOf("\n");
				}
			};

			const onStderr = (chunk: Buffer | string) => {
				stderrBuffer += chunk.toString();
			};

			const onError = (err: Error) => {
				if (settled) return;
				settled = true;
				cleanup();
				rejectReady(new Error(`Failed to spawn Cakebase sidecar: ${err.message}`));
			};

			const onExit = (code: number | null, signal: NodeJS.Signals | null) => {
				if (settled) return;
				settled = true;
				cleanup();
				rejectReady(
					new Error(
						`Cakebase sidecar exited before ready (code=${code}, signal=${signal}).\nstderr:\n${stderrBuffer}`,
					),
				);
			};

			child.stdout?.on("data", onStdout);
			child.stderr?.on("data", onStderr);
			child.once("error", onError);
			child.once("exit", onExit);
		});

		this.localUrl = ready.url;
		this.localPort = ready.port;
		if (!this.isRemote) {
			this.activeUrl = ready.url;
			this.activeSecret = this._proxySecret;
		}

		// Verify health endpoint before returning control to the desktop shell.
		const healthRes = await fetch(`${ready.url}/healthz`);
		if (!healthRes.ok) {
			await this.stop();
			throw new Error(`Cakebase sidecar /healthz failed with status ${healthRes.status}`);
		}

		return ready;
	}

	/**
	 * Switch requests between the local offline sidecar and a remote hosted Cakebase URL.
	 * Pass `url = "local"` (or the local sidecar URL) to return to the local sidecar.
	 */
	setTarget(url: string, secret?: string): SidecarTargetInfo {
		const trimmed = url.trim().replace(/\/+$/, "");
		if (!trimmed || trimmed === "local" || (this.localUrl && trimmed === this.localUrl)) {
			if (!this.localUrl) {
				throw new Error("Local sidecar has not been started yet");
			}
			this.activeUrl = this.localUrl;
			this.activeSecret = this._proxySecret;
			this.isRemote = false;
			return { url: this.activeUrl, isRemote: false };
		}

		this.activeUrl = trimmed;
		this.activeSecret = secret ?? "";
		this.isRemote = true;
		return { url: this.activeUrl, isRemote: true };
	}

	/**
	 * Forward a request to the active target (local sidecar or remote hosted Cakebase),
	 * automatically injecting `x-cakebase-proxy-secret` when configured.
	 */
	async proxyFetch(path: string, init: RequestInit = {}): Promise<Response> {
		const baseUrl = this.url;
		if (!baseUrl) {
			throw new Error("CakebaseSidecarManager has no active target URL. Call start() first.");
		}
		const normalizedPath = path.startsWith("/") ? path : `/${path}`;
		const headers = new Headers(init.headers);
		if (this.activeSecret) {
			headers.set("x-cakebase-proxy-secret", this.activeSecret);
		}
		return fetch(`${baseUrl}${normalizedPath}`, {
			...init,
			headers,
		});
	}

	/**
	 * Gracefully stop the sidecar via SIGTERM and wait for it to exit cleanly.
	 * Returns the child exit code (or `null` if no process was running).
	 */
	async stop(timeoutMs = 5000): Promise<number | null> {
		const child = this.child;
		if (!child) {
			return null;
		}
		this.child = null;

		if (child.exitCode !== null) {
			return child.exitCode;
		}

		return new Promise<number | null>((resolveStop) => {
			let finished = false;

			const done = (code: number | null) => {
				if (finished) return;
				finished = true;
				clearTimeout(killTimer);
				resolveStop(code);
			};

			const killTimer = setTimeout(() => {
				if (child.exitCode === null) {
					try {
						child.kill("SIGKILL");
					} catch {
						// Process already gone.
					}
				}
			}, timeoutMs);

			child.once("exit", (code) => {
				done(code);
			});

			try {
				child.kill("SIGTERM");
			} catch {
				done(child.exitCode);
			}
		});
	}
}
