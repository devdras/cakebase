import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	readLinkConfig,
	runLinkCommand,
	runPromoteCommand,
	runPullCommand,
	type CloudFetchLike,
} from "../src/cli-cloud.ts";
import {
	detectGitWorktree,
	readDaemonState,
	runWorktreeDevDaemon,
	sanitizeBranchLabel,
} from "../src/daemon.ts";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
	const dir = mkdtempSync(join(tmpdir(), prefix));
	tempDirs.push(dir);
	return dir;
}

afterEach(() => {
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop();
		if (dir) rmSync(dir, { recursive: true, force: true });
	}
});

describe("daemon & worktree detection", () => {
	test("sanitizeBranchLabel produces valid RFC-1123 DNS labels", () => {
		expect(sanitizeBranchLabel("feature/Payments_V2")).toBe("feature-payments-v2");
		expect(sanitizeBranchLabel("  __my///weird--branch__ ")).toBe("my-weird-branch");
		expect(sanitizeBranchLabel("!!!")).toBe("main");
		const longLabel = sanitizeBranchLabel(`feat/${"a".repeat(80)}`);
		expect(longLabel.length).toBe(63);
		expect(longLabel.startsWith("feat-")).toBe(true);
	});

	test("detectGitWorktree detects main repo, linked worktree, and non-git dir", async () => {
		const nonGit = makeTempDir("cb-non-git-");
		const nonGitInfo = await detectGitWorktree(nonGit);
		expect(nonGitInfo.isGitRepo).toBe(false);
		expect(nonGitInfo.gitCommonDir).toBeNull();
		expect(nonGitInfo.branch).toBe("main");

		const repo = makeTempDir("cb-git-repo-");
		const wt = makeTempDir("cb-git-wt-");
		const git = (cwd: string, args: string[]) => {
			const res = Bun.spawnSync(["git", ...args], {
				cwd,
				stdout: "pipe",
				stderr: "pipe",
				env: {
					...process.env,
					GIT_AUTHOR_NAME: "Test",
					GIT_AUTHOR_EMAIL: "test@example.com",
					GIT_COMMITTER_NAME: "Test",
					GIT_COMMITTER_EMAIL: "test@example.com",
				},
			});
			if (res.exitCode !== 0) {
				throw new Error(`git ${args.join(" ")} failed: ${new TextDecoder().decode(res.stderr)}`);
			}
		};

		git(repo, ["init", "-b", "main"]);
		Bun.write(join(repo, "README.md"), "hello\n");
		git(repo, ["add", "."]);
		git(repo, ["commit", "-m", "init"]);
		git(repo, ["worktree", "add", "-b", "feat/auth_flow", wt]);

		const mainInfo = await detectGitWorktree(repo);
		const wtInfo = await detectGitWorktree(wt);

		expect(mainInfo.isGitRepo).toBe(true);
		expect(wtInfo.isGitRepo).toBe(true);
		expect(mainInfo.gitCommonDir).toBe(wtInfo.gitCommonDir);
		expect(mainInfo.branch).toBe("main");
		expect(wtInfo.rawBranch).toBe("feat/auth_flow");
		expect(wtInfo.branch).toBe("feat-auth-flow");
	});

	test("runWorktreeDevDaemon shares one daemon across worktrees and cleans up state file", async () => {
		const dataDir = makeTempDir("cb-daemon-data-");
		const daemonCtrl = new AbortController();
		const clientCtrl = new AbortController();
		const registered: Array<{ action: string; branch: string; worktreePath: string }> = [];
		let serverStopped = false;
		let serverStartCount = 0;

		const mockFetch = async (input: string | URL | Request, init?: RequestInit) => {
			const url = typeof input === "string" ? input : input.toString();
			if (url.endsWith("/healthz")) {
				return new Response(JSON.stringify({ ok: true }), { status: 200 });
			}
			if (url.endsWith("/_daemon/register") || url.endsWith("/_daemon/unregister")) {
				const body = JSON.parse(String(init?.body ?? "{}")) as {
					branch: string;
					worktreePath: string;
				};
				registered.push({
					action: url.endsWith("/register") ? "register" : "unregister",
					branch: body.branch,
					worktreePath: body.worktreePath,
				});
				return new Response(JSON.stringify({ ok: true }), { status: 200 });
			}
			return new Response("not found", { status: 404 });
		};

		let daemonReadyRole = "";
		let clientReadyRole = "";
		let statePath: string;

		const daemonPromise = runWorktreeDevDaemon({
			cwd: dataDir,
			port: 4999,
			dataDir,
			signal: daemonCtrl.signal,
			fetchImpl: mockFetch,
			startServer: async (cfg) => {
				serverStartCount += 1;
				return {
					port: cfg.port,
					hostname: cfg.hostname,
					url: `http://${cfg.hostname}:${cfg.port}`,
					stop: async () => {
						serverStopped = true;
					},
				};
			},
			onReady: (info) => {
				daemonReadyRole = info.role;
			},
		});

		// Wait until daemon writes state file
		statePath = join(dataDir, ".cakebase-daemon.json");
		for (let i = 0; i < 40 && !existsSync(statePath); i += 1) {
			await new Promise((r) => setTimeout(r, 10));
		}
		expect(readDaemonState(statePath)?.port).toBe(4999);

		const clientPromise = runWorktreeDevDaemon({
			cwd: dataDir,
			port: 4999,
			dataDir,
			signal: clientCtrl.signal,
			fetchImpl: mockFetch,
			startServer: async () => {
				throw new Error("Client should not start a second server");
			},
			onReady: (info) => {
				clientReadyRole = info.role;
			},
		});

		await new Promise((r) => setTimeout(r, 20));
		expect(daemonReadyRole).toBe("daemon");
		expect(clientReadyRole).toBe("client");
		expect(serverStartCount).toBe(1);

		// Stopping client must NOT remove daemon state or stop server
		clientCtrl.abort();
		const clientResult = await clientPromise;
		expect(clientResult.role).toBe("client");
		expect(existsSync(statePath)).toBe(true);
		expect(serverStopped).toBe(false);

		// Stopping daemon MUST clean up state and stop server
		daemonCtrl.abort();
		const daemonResult = await daemonPromise;
		expect(daemonResult.role).toBe("daemon");
		expect(existsSync(statePath)).toBe(false);
		expect(serverStopped).toBe(true);
		expect(registered.filter((e) => e.action === "register").length).toBe(2);
		expect(registered.filter((e) => e.action === "unregister").length).toBe(2);
	});
});

describe("cli-cloud: link, pull, promote", () => {
	test("link, pull, and promote (dry-run and apply)", async () => {
		const cwd = makeTempDir("cb-cloud-");
		const linked = await runLinkCommand(cwd, {
			env: "staging",
			url: "https://cakebase.staging.example.com/",
			token: "tok_admin",
			branch: "staging",
		});

		expect(linked.url).toBe("https://cakebase.staging.example.com");
		expect(readLinkConfig(cwd)?.env).toBe("staging");

		const appliedPosts: Array<{ url: string; branch: string | null; body: unknown }> = [];
		const mockFetch: CloudFetchLike = async (input, init) => {
			const url = new URL(typeof input === "string" ? input : input.toString());
			const headers = new Headers(init?.headers);
			const method = (init?.method ?? "GET").toUpperCase();
			const branch = headers.get("x-cakebase-branch");

			if (method === "GET" && url.pathname === "/v1/collections") {
				return new Response(
					JSON.stringify({ collections: [{ name: "users", fields: [{ name: "email" }] }] }),
					{ status: 200 },
				);
			}
			if (method === "GET" && url.pathname === "/_admin/api/secrets") {
				return new Response(
					JSON.stringify({
						secrets: [{ key: "PUBLIC_API", scope: "build_public", version: 1, value: "STRIP_ME" }],
					}),
					{ status: 200 },
				);
			}
			if (method === "GET" && url.pathname === "/_admin/api/flags") {
				const flags =
					branch === "staging"
						? [
								{ key: "new_checkout", enabled: true },
								{ key: "existing_flag", enabled: true },
							]
						: [{ key: "existing_flag", enabled: false }];
				return new Response(JSON.stringify({ flags }), { status: 200 });
			}
			if (method === "GET" && url.pathname === "/_admin/api/i18n/namespaces") {
				return new Response(JSON.stringify({ namespaces: ["common", "auth"] }), { status: 200 });
			}
			if (method === "GET" && url.pathname === "/_admin/api/branches/diff") {
				return new Response(JSON.stringify({ addedTables: ["invoices"] }), { status: 200 });
			}
			if (method === "GET" && url.pathname === "/v1/ai/prompts") {
				const prompts =
					branch === "staging"
						? [{ slug: "welcome", content: "v2" }]
						: [{ slug: "welcome", content: "v1" }];
				return new Response(JSON.stringify({ prompts }), { status: 200 });
			}
			if (method === "POST") {
				appliedPosts.push({
					url: url.pathname,
					branch,
					body: JSON.parse(String(init?.body ?? "{}")),
				});
				return new Response(JSON.stringify({ ok: true }), { status: 200 });
			}
			return new Response("not found", { status: 404 });
		};

		const pullResult = await runPullCommand(cwd, { fetchImpl: mockFetch });
		expect(pullResult.collectionsWritten).toEqual(["users"]);
		expect(pullResult.secretsCount).toBe(1);
		expect(pullResult.flagsCount).toBe(2);
		expect(pullResult.i18nNamespacesCount).toBe(2);
		const secretsFile = readFileSync(join(pullResult.outputDir, "secrets.metadata.json"), "utf8");
		expect(secretsFile).not.toContain("STRIP_ME");

		const dryPlan = await runPromoteCommand(cwd, {
			from: "staging",
			to: "main",
			dryRun: true,
			fetchImpl: mockFetch,
		});
		expect(dryPlan.dryRun).toBe(true);
		expect(dryPlan.flagsToCreate.length).toBe(1);
		expect(dryPlan.flagsToUpdate.length).toBe(1);
		expect(dryPlan.promptsToSync.length).toBe(1);
		expect(dryPlan.applied).toEqual({ flags: 0, prompts: 0 });
		expect(appliedPosts.length).toBe(0);

		const livePlan = await runPromoteCommand(cwd, {
			from: "staging",
			to: "main",
			dryRun: false,
			fetchImpl: mockFetch,
		});
		expect(livePlan.applied).toEqual({ flags: 2, prompts: 1 });
		expect(appliedPosts.length).toBe(3);
		expect(appliedPosts.every((p) => p.branch === "main")).toBe(true);
	});
});
