import {
	existsSync,
	mkdirSync,
	readFileSync,
	realpathSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";

export interface GitWorktreeInfo {
	isGitRepo: boolean;
	gitCommonDir: string | null;
	rawBranch: string;
	branch: string;
	worktreePath: string;
}

export interface DaemonStateFile {
	pid: number;
	port: number;
	hostname: string;
	dataDir: string;
	startedAt: string;
	gitCommonDir: string;
}

export interface DaemonStartedServer {
	port: number;
	hostname: string;
	url: string;
	stop(): Promise<void>;
}

export interface RunWorktreeDevDaemonOptions {
	cwd?: string;
	port?: number;
	hostname?: string;
	dataDir?: string;
	startServer: (cfg: {
		port: number;
		hostname: string;
		dataDir: string;
		initialBranch: string;
	}) => Promise<DaemonStartedServer>;
	onReady?: (info: {
		role: "daemon" | "client";
		branch: string;
		url: string;
		daemonUrl: string;
	}) => void;
	signal?: AbortSignal;
	fetchImpl?: (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
}

export interface RunWorktreeDevDaemonResult {
	role: "daemon" | "client";
	branch: string;
	url: string;
	daemonUrl: string;
	statePath: string;
}

/**
 * Normalizes a Git branch name into a valid RFC-1123 DNS subdomain label.
 * Lowercases, replaces `/` `_` and invalid chars with `-`, collapses hyphens,
 * strips leading/trailing hyphens, caps length at 63 chars (fallback `"main"`).
 */
export function sanitizeBranchLabel(raw: string): string {
	const cleaned = raw
		.trim()
		.toLowerCase()
		.replace(/[/_]+/g, "-")
		.replace(/[^a-z0-9-]+/g, "-")
		.replace(/-+/g, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, 63)
		.replace(/-+$/g, "");
	return cleaned || "main";
}

function runGit(cwd: string, args: string[]): string | null {
	try {
		const proc = Bun.spawnSync(["git", ...args], {
			cwd,
			stdout: "pipe",
			stderr: "ignore",
		});
		if (proc.exitCode !== 0) {
			return null;
		}
		const output = new TextDecoder().decode(proc.stdout).trim();
		return output || null;
	} catch {
		return null;
	}
}

export async function detectGitWorktree(cwd: string): Promise<GitWorktreeInfo> {
	const resolvedCwd = resolve(cwd);
	const rawCommonDir = runGit(resolvedCwd, ["rev-parse", "--git-common-dir"]);
	if (!rawCommonDir) {
		return {
			isGitRepo: false,
			gitCommonDir: null,
			rawBranch: "main",
			branch: "main",
			worktreePath: resolvedCwd,
		};
	}

	const resolvedCommonDir = resolve(resolvedCwd, rawCommonDir);
	const gitCommonDir = existsSync(resolvedCommonDir)
		? realpathSync(resolvedCommonDir)
		: resolvedCommonDir;
	const rawBranch = runGit(resolvedCwd, ["rev-parse", "--abbrev-ref", "HEAD"]) ?? "main";
	const branch =
		rawBranch === "HEAD"
			? sanitizeBranchLabel(runGit(resolvedCwd, ["rev-parse", "--short", "HEAD"]) ?? "main")
			: sanitizeBranchLabel(rawBranch);

	return {
		isGitRepo: true,
		gitCommonDir,
		rawBranch,
		branch,
		worktreePath: resolvedCwd,
	};
}

export function readDaemonState(statePath: string): DaemonStateFile | null {
	try {
		if (!existsSync(statePath)) return null;
		const text = readFileSync(statePath, "utf8");
		const parsed = JSON.parse(text) as Partial<DaemonStateFile>;
		if (
			typeof parsed.pid !== "number" ||
			typeof parsed.port !== "number" ||
			typeof parsed.hostname !== "string" ||
			typeof parsed.dataDir !== "string"
		) {
			return null;
		}
		return {
			pid: parsed.pid,
			port: parsed.port,
			hostname: parsed.hostname,
			dataDir: parsed.dataDir,
			startedAt: typeof parsed.startedAt === "string" ? parsed.startedAt : new Date().toISOString(),
			gitCommonDir: typeof parsed.gitCommonDir === "string" ? parsed.gitCommonDir : "",
		};
	} catch {
		return null;
	}
}

export function writeDaemonState(statePath: string, state: DaemonStateFile): void {
	const dir = dirname(statePath);
	mkdirSync(dir, { recursive: true });
	const tmpPath = `${statePath}.${process.pid}.${Date.now()}.tmp`;
	writeFileSync(tmpPath, `${JSON.stringify(state, null, 2)}\n`, "utf8");
	renameSync(tmpPath, statePath);
}

export function removeDaemonState(statePath: string): void {
	try {
		if (existsSync(statePath)) {
			rmSync(statePath, { force: true });
		}
	} catch {
		// Best-effort cleanup
	}
}

function normalizeClientHost(hostname: string): string {
	if (hostname === "0.0.0.0" || hostname === "::") {
		return "127.0.0.1";
	}
	return hostname;
}

async function isDaemonAlive(
	state: DaemonStateFile,
	fetchImpl: (input: string | URL | Request, init?: RequestInit) => Promise<Response>,
): Promise<boolean> {
	const host = normalizeClientHost(state.hostname);
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), 1000);
	try {
		const res = await fetchImpl(`http://${host}:${state.port}/healthz`, {
			method: "GET",
			signal: controller.signal,
		});
		return res.ok;
	} catch {
		return false;
	} finally {
		clearTimeout(timer);
	}
}

async function postDaemonControl(
	daemonUrl: string,
	path: "/_daemon/register" | "/_daemon/unregister",
	payload: { branch: string; worktreePath: string },
	fetchImpl: (input: string | URL | Request, init?: RequestInit) => Promise<Response>,
): Promise<void> {
	try {
		await fetchImpl(`${daemonUrl}${path}`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(payload),
		});
	} catch {
		// Ignore network errors during best-effort registration/unregistration
	}
}

function waitForShutdown(signal?: AbortSignal): Promise<void> {
	if (signal?.aborted) {
		return Promise.resolve();
	}
	return new Promise((resolveDone) => {
		let settled = false;
		const finish = () => {
			if (settled) return;
			settled = true;
			process.off("SIGINT", finish);
			process.off("SIGTERM", finish);
			signal?.removeEventListener("abort", finish);
			resolveDone();
		};
		process.on("SIGINT", finish);
		process.on("SIGTERM", finish);
		signal?.addEventListener("abort", finish, { once: true });
	});
}

export async function runWorktreeDevDaemon(
	opts: RunWorktreeDevDaemonOptions,
): Promise<RunWorktreeDevDaemonResult> {
	const cwd = resolve(opts.cwd ?? process.cwd());
	const requestedPort = opts.port ?? 8080;
	const hostname = opts.hostname ?? "127.0.0.1";
	const dataDir = resolve(opts.dataDir ?? join(cwd, ".cakebase"));
	const fetchImpl = opts.fetchImpl ?? globalThis.fetch.bind(globalThis);

	const worktree = await detectGitWorktree(cwd);
	const stateDir = worktree.gitCommonDir ?? dataDir;
	const statePath = join(stateDir, ".cakebase-daemon.json");

	const attachAsClient = async (existing: DaemonStateFile): Promise<RunWorktreeDevDaemonResult> => {
		const daemonUrl = `http://${normalizeClientHost(existing.hostname)}:${existing.port}`;
		const branchUrl = `http://${worktree.branch}.localhost:${existing.port}`;
		await postDaemonControl(
			daemonUrl,
			"/_daemon/register",
			{ branch: worktree.branch, worktreePath: worktree.worktreePath },
			fetchImpl,
		);
		opts.onReady?.({
			role: "client",
			branch: worktree.branch,
			url: branchUrl,
			daemonUrl,
		});
		await waitForShutdown(opts.signal);
		await postDaemonControl(
			daemonUrl,
			"/_daemon/unregister",
			{ branch: worktree.branch, worktreePath: worktree.worktreePath },
			fetchImpl,
		);
		return {
			role: "client",
			branch: worktree.branch,
			url: branchUrl,
			daemonUrl,
			statePath,
		};
	};

	const existing = readDaemonState(statePath);
	if (existing && (await isDaemonAlive(existing, fetchImpl))) {
		return attachAsClient(existing);
	}

	let started: DaemonStartedServer;
	try {
		started = await opts.startServer({
			port: requestedPort,
			hostname,
			dataDir,
			initialBranch: worktree.branch,
		});
	} catch (err) {
		// Handle concurrent startup race: if another worktree won the bind, attach as client.
		const raced = readDaemonState(statePath);
		if (raced && (await isDaemonAlive(raced, fetchImpl))) {
			return attachAsClient(raced);
		}
		throw err;
	}

	const daemonUrl = `http://${normalizeClientHost(started.hostname)}:${started.port}`;
	const branchUrl = `http://${worktree.branch}.localhost:${started.port}`;
	const state: DaemonStateFile = {
		pid: process.pid,
		port: started.port,
		hostname: started.hostname,
		dataDir,
		startedAt: new Date().toISOString(),
		gitCommonDir: stateDir,
	};
	writeDaemonState(statePath, state);

	await postDaemonControl(
		daemonUrl,
		"/_daemon/register",
		{ branch: worktree.branch, worktreePath: worktree.worktreePath },
		fetchImpl,
	);

	opts.onReady?.({
		role: "daemon",
		branch: worktree.branch,
		url: branchUrl,
		daemonUrl,
	});

	await waitForShutdown(opts.signal);

	await postDaemonControl(
		daemonUrl,
		"/_daemon/unregister",
		{ branch: worktree.branch, worktreePath: worktree.worktreePath },
		fetchImpl,
	);

	const currentState = readDaemonState(statePath);
	if (currentState && currentState.pid === process.pid) {
		removeDaemonState(statePath);
	}

	await started.stop();

	return {
		role: "daemon",
		branch: worktree.branch,
		url: branchUrl,
		daemonUrl,
		statePath,
	};
}
