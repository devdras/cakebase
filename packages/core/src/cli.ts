#!/usr/bin/env bun
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { assertDevMcpAllowed, startDevMcpStdio } from "@cakebase/ai";
import type { SecretScope } from "@cakebase/secrets";
import type { ServerRole } from "@cakebase/server";
import { runLinkCommand, runPromoteCommand, runPullCommand } from "./cli-cloud.ts";
import { type CakebaseExportBundle, createCakebase } from "./create-cakebase.ts";
import { runWorktreeDevDaemon } from "./daemon.ts";

const VERSION = "0.1.0";

const HELP_TEXT = `cakebase v${VERSION} — Bun-native Backend-as-a-Service

Usage:
  cakebase serve [--role=all|api|worker|admin] [--port=8080] [--host=127.0.0.1] [--data-dir=./.cakebase]
  cakebase dev [--port=8080] [--data-dir=./.cakebase]
  cakebase migrate [--dry-run] [--branch=main] [--data-dir=./.cakebase]
  cakebase branch list [--data-dir=./.cakebase]
  cakebase branch create <name> [--from=main] [--data-dir=./.cakebase]
  cakebase branch delete <name> [--data-dir=./.cakebase]
  cakebase branch diff <a> <b> [--data-dir=./.cakebase]
  cakebase secrets set <key> <value> [--scope=runtime_secret|build_public] [--branch=main] [--project=default]
  cakebase secrets get <key> [--branch=main] [--project=default] [--allowed-scopes=runtime_secret,build_public]
  cakebase secrets list [--branch=main] [--project=default]
  cakebase secrets delete <key> [--branch=main] [--project=default]
  cakebase secrets rotate [--project=default]
  cakebase export [--branch=main] [--out=export.json]
  cakebase import <file.json> [--branch=main]
  cakebase link --env <env> --url <url> [--token=<token>] [--branch=main]
  cakebase pull [--env=<env>]
  cakebase promote --from=<branch> --to=<branch> [--dry-run]
  cakebase mcp stdio [--data-dir=./.cakebase]
  cakebase --help | --version
`;

interface ParsedArgs {
	positionals: string[];
	flags: Record<string, string | boolean>;
}

function parseArgs(argv: string[]): ParsedArgs {
	const positionals: string[] = [];
	const flags: Record<string, string | boolean> = {};

	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (arg === "--") {
			positionals.push(...argv.slice(i + 1));
			break;
		}
		if (arg.startsWith("--")) {
			const eq = arg.indexOf("=");
			if (eq !== -1) {
				flags[arg.slice(2, eq)] = arg.slice(eq + 1);
			} else {
				const key = arg.slice(2);
				const next = argv[i + 1];
				if (next && !next.startsWith("-")) {
					flags[key] = next;
					i++;
				} else {
					flags[key] = true;
				}
			}
		} else if (arg === "-h") {
			flags.help = true;
		} else if (arg === "-v") {
			flags.version = true;
		} else {
			positionals.push(arg);
		}
	}

	return { positionals, flags };
}

function getStringFlag(flags: Record<string, string | boolean>, key: string): string | undefined {
	const val = flags[key];
	return typeof val === "string" ? val : undefined;
}

function getPortFlag(flags: Record<string, string | boolean>): number | undefined {
	const raw = getStringFlag(flags, "port");
	if (!raw) return undefined;
	const n = Number.parseInt(raw, 10);
	if (!Number.isFinite(n) || n <= 0) {
		throw new Error(`Invalid port: ${raw}`);
	}
	return n;
}

function printJson(value: unknown): void {
	process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

async function main(): Promise<void> {
	const { positionals, flags } = parseArgs(process.argv.slice(2));

	if (flags.version || positionals[0] === "version") {
		process.stdout.write(`${VERSION}\n`);
		return;
	}

	if (flags.help || positionals.length === 0 || positionals[0] === "help") {
		process.stdout.write(HELP_TEXT);
		return;
	}

	const command = positionals[0];
	const dataDir = getStringFlag(flags, "data-dir");
	const port = getPortFlag(flags);
	const hostname = getStringFlag(flags, "host");
	const role = getStringFlag(flags, "role") as ServerRole | undefined;
	const projectId = getStringFlag(flags, "project");

	const commonOpts = {
		...(dataDir ? { dataDir } : {}),
		...(port !== undefined ? { port } : {}),
		...(hostname ? { hostname } : {}),
		...(role ? { role } : {}),
		...(projectId ? { projectId } : {}),
	};

	if (command === "serve") {
		const instance = await createCakebase(commonOpts);
		const addr = await instance.start();
		process.stdout.write(`cakebase (${instance.config.role ?? "all"}) listening on ${addr.url}\n`);

		let shuttingDown = false;
		const shutdown = async (signal: string) => {
			if (shuttingDown) return;
			shuttingDown = true;
			process.stdout.write(`\nReceived ${signal}, shutting down gracefully...\n`);
			await instance.stop();
			process.exit(0);
		};

		process.on("SIGINT", () => void shutdown("SIGINT"));
		process.on("SIGTERM", () => void shutdown("SIGTERM"));
		return;
	}

	if (command === "dev") {
		await runWorktreeDevDaemon({
			cwd: process.cwd(),
			port: port ?? 8080,
			hostname: hostname ?? "127.0.0.1",
			dataDir,
			startServer: async (cfg) => {
				const instance = await createCakebase({
					...commonOpts,
					port: cfg.port,
					hostname: cfg.hostname,
					dataDir: cfg.dataDir,
				});
				const addr = await instance.start();
				return {
					port: addr.port,
					hostname: addr.hostname,
					url: addr.url,
					stop: () => instance.stop(),
				};
			},
			onReady: (info) => {
				process.stdout.write(
					`cakebase dev (${info.role}) branch=${info.branch} url=${info.url} daemon=${info.daemonUrl}\n`,
				);
			},
		});
		return;
	}

	if (command === "link") {
		const env = getStringFlag(flags, "env") ?? positionals[1];
		const url = getStringFlag(flags, "url");
		if (!env || !url) {
			throw new Error(
				"Usage: cakebase link --env <env> --url <url> [--token=<token>] [--branch=main]",
			);
		}
		const result = runLinkCommand(process.cwd(), {
			env,
			url,
			token: getStringFlag(flags, "token"),
			branch: getStringFlag(flags, "branch"),
		});
		printJson(result);
		return;
	}

	if (command === "pull") {
		const result = await runPullCommand(process.cwd(), {
			env: getStringFlag(flags, "env"),
		});
		printJson(result);
		return;
	}

	if (command === "promote") {
		const from = getStringFlag(flags, "from");
		const to = getStringFlag(flags, "to");
		if (!from || !to) {
			throw new Error("Usage: cakebase promote --from=<branch> --to=<branch> [--dry-run]");
		}
		const result = await runPromoteCommand(process.cwd(), {
			from,
			to,
			dryRun: Boolean(flags["dry-run"]),
		});
		printJson(result);
		return;
	}

	const instance = await createCakebase(commonOpts);
	try {
		switch (command) {
			case "migrate": {
				const branch = getStringFlag(flags, "branch") ?? "main";
				const dryRun = Boolean(flags["dry-run"]);
				const plan = await instance.migrate({ branch, dryRun });
				printJson({ branch, dryRun, plan });
				break;
			}

			case "branch": {
				const sub = positionals[1];
				switch (sub) {
					case "list": {
						const branches = await instance.branches.listBranches();
						printJson({ branches });
						break;
					}
					case "create": {
						const name = positionals[2];
						if (!name) throw new Error("Usage: cakebase branch create <name> [--from=main]");
						const from = getStringFlag(flags, "from") ?? "main";
						const branch = await instance.branches.createBranch(name, from);
						printJson({ branch });
						break;
					}
					case "delete": {
						const name = positionals[2];
						if (!name) throw new Error("Usage: cakebase branch delete <name>");
						await instance.branches.deleteBranch(name);
						printJson({ deleted: true, name });
						break;
					}
					case "diff": {
						const a = positionals[2];
						const b = positionals[3];
						if (!a || !b) throw new Error("Usage: cakebase branch diff <a> <b>");
						const diff = await instance.branches.diffBranches(a, b);
						printJson(diff);
						break;
					}
					default:
						throw new Error(`Unknown branch subcommand: ${sub ?? "(none)"}`);
				}
				break;
			}

			case "secrets": {
				const sub = positionals[1];
				const branch = getStringFlag(flags, "branch") ?? "main";
				const project = projectId ?? instance.config.projectId ?? "default";

				switch (sub) {
					case "set": {
						const key = positionals[2];
						const value = positionals[3];
						if (!key || value === undefined) {
							throw new Error(
								"Usage: cakebase secrets set <key> <value> [--scope=runtime_secret|build_public] [--branch=main] [--project=default]",
							);
						}
						const scope = (getStringFlag(flags, "scope") ?? "runtime_secret") as SecretScope;
						const meta = await instance.secrets.setSecret({
							key,
							value,
							scope,
							branch,
							projectId: project,
						});
						printJson({ secret: meta });
						break;
					}
					case "get": {
						const key = positionals[2];
						if (!key) {
							throw new Error(
								"Usage: cakebase secrets get <key> [--branch=main] [--project=default] [--allowed-scopes=...]",
							);
						}
						const allowedScopesRaw = getStringFlag(flags, "allowed-scopes");
						const allowedScopes = allowedScopesRaw
							? (allowedScopesRaw
									.split(",")
									.map((s) => s.trim())
									.filter(Boolean) as SecretScope[])
							: undefined;
						const value = await instance.secrets.getSecret({
							key,
							branch,
							projectId: project,
							...(allowedScopes ? { allowedScopes } : {}),
						});
						process.stdout.write(`${value}\n`);
						break;
					}
					case "list": {
						const secrets = await instance.secrets.listSecrets({ branch, projectId: project });
						printJson({ secrets });
						break;
					}
					case "delete": {
						const key = positionals[2];
						if (!key) {
							throw new Error(
								"Usage: cakebase secrets delete <key> [--branch=main] [--project=default]",
							);
						}
						const deleted = await instance.secrets.deleteSecret({
							key,
							branch,
							projectId: project,
						});
						printJson({ deleted, key, branch, projectId: project });
						break;
					}
					case "rotate": {
						const result = await instance.secrets.rotateProjectDek(project);
						printJson({ rotated: true, projectId: project, result });
						break;
					}
					default:
						throw new Error(`Unknown secrets subcommand: ${sub ?? "(none)"}`);
				}
				break;
			}

			case "export": {
				const branch = getStringFlag(flags, "branch") ?? "main";
				const outPath = getStringFlag(flags, "out") ?? "export.json";
				const bundle = await instance.exportData(branch);
				writeFileSync(outPath, `${JSON.stringify(bundle, null, 2)}\n`, "utf8");
				printJson({ exported: true, branch, out: outPath });
				break;
			}

			case "import": {
				const filePath = positionals[1];
				if (!filePath) throw new Error("Usage: cakebase import <file.json> [--branch=main]");
				if (!existsSync(filePath)) throw new Error(`File not found: ${filePath}`);
				const branch = getStringFlag(flags, "branch") ?? "main";
				const bundle = JSON.parse(readFileSync(filePath, "utf8")) as CakebaseExportBundle;
				const result = await instance.importData(bundle, branch);
				printJson({ ...result, branch, file: filePath });
				break;
			}

			case "mcp": {
				const sub = positionals[1];
				if (sub !== "stdio") {
					throw new Error(`Unknown mcp subcommand: ${sub ?? "(none)"}. Use: cakebase mcp stdio`);
				}
				assertDevMcpAllowed(instance.mcpConfig);
				await startDevMcpStdio(instance.devMcpDeps, instance.mcpConfig);
				await new Promise<void>((resolve) => {
					const shutdown = () => resolve();
					process.once("SIGINT", shutdown);
					process.once("SIGTERM", shutdown);
					process.stdin.once("end", shutdown);
					process.stdin.once("close", shutdown);
				});
				break;
			}

			default:
				throw new Error(`Unknown command: ${command}`);
		}
	} finally {
		await instance.stop();
	}
}

main().catch((err: unknown) => {
	const message = err instanceof Error ? err.message : String(err);
	process.stderr.write(`Error: ${message}\n`);
	process.exit(1);
});
