import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

export type CloudFetchLike = (
	input: string | URL | Request,
	init?: RequestInit,
) => Promise<Response>;

export interface LinkConfig {
	env: string;
	url: string;
	token?: string;
	branch: string;
	linkedAt: string;
}

export interface RunLinkCommandOptions {
	env: string;
	url: string;
	token?: string;
	branch?: string;
}

export interface RunPullCommandOptions {
	env?: string;
	fetchImpl?: CloudFetchLike;
}

export interface PullCommandResult {
	link: LinkConfig;
	collectionsWritten: string[];
	secretsCount: number;
	flagsCount: number;
	i18nNamespacesCount: number;
	outputDir: string;
}

export interface RunPromoteCommandOptions {
	from: string;
	to: string;
	dryRun?: boolean;
	fetchImpl?: CloudFetchLike;
}

export interface PromotionPlan {
	from: string;
	to: string;
	dryRun: boolean;
	schemaDiff: unknown;
	flagsToCreate: Array<Record<string, unknown>>;
	flagsToUpdate: Array<Record<string, unknown>>;
	promptsToSync: Array<Record<string, unknown>>;
	applied: {
		flags: number;
		prompts: number;
	};
}

function getLinkPath(cwd: string): string {
	return join(resolve(cwd), ".cakebase", "link.json");
}

function buildHeaders(link: LinkConfig, branch?: string): Headers {
	const headers = new Headers();
	headers.set("x-cakebase-branch", branch ?? link.branch);
	if (link.token) {
		headers.set("authorization", `Bearer ${link.token}`);
	}
	return headers;
}

async function fetchJson<T>(
	fetchImpl: CloudFetchLike,
	url: string,
	init?: RequestInit,
): Promise<T> {
	const res = await fetchImpl(url, init);
	const text = await res.text();
	if (!res.ok) {
		throw new Error(`Cakebase cloud request failed (${res.status}) for ${url}: ${text}`);
	}
	if (!text.trim()) {
		return {} as T;
	}
	return JSON.parse(text) as T;
}

export function readLinkConfig(cwd: string): LinkConfig | null {
	const path = getLinkPath(cwd);
	if (!existsSync(path)) {
		return null;
	}
	const raw = readFileSync(path, "utf8");
	return JSON.parse(raw) as LinkConfig;
}

export async function runLinkCommand(
	cwd: string,
	opts: RunLinkCommandOptions,
): Promise<LinkConfig> {
	const normalizedUrl = opts.url.replace(/\/+$/, "");
	const config: LinkConfig = {
		env: opts.env,
		url: normalizedUrl,
		token: opts.token,
		branch: opts.branch ?? "main",
		linkedAt: new Date().toISOString(),
	};
	const dir = join(resolve(cwd), ".cakebase");
	mkdirSync(dir, { recursive: true });
	writeFileSync(getLinkPath(cwd), `${JSON.stringify(config, null, 2)}\n`, "utf8");
	return config;
}

function sanitizeFileSegment(name: string): string {
	return name.replace(/[^a-zA-Z0-9._-]+/g, "_");
}

export async function runPullCommand(
	cwd: string,
	opts: RunPullCommandOptions = {},
): Promise<PullCommandResult> {
	const link = readLinkConfig(cwd);
	if (!link) {
		throw new Error("Project is not linked. Run `cakebase link` first.");
	}
	const fetchImpl = opts.fetchImpl ?? globalThis.fetch.bind(globalThis);
	const headers = buildHeaders(link);
	const outputDir = join(
		resolve(cwd),
		".cakebase",
		"pulled",
		sanitizeFileSegment(opts.env ?? link.env),
	);
	const collectionsDir = join(outputDir, "collections");
	mkdirSync(collectionsDir, { recursive: true });

	const collectionsRes = await fetchJson<{ collections?: unknown[] } | unknown[]>(
		fetchImpl,
		`${link.url}/v1/collections`,
		{ method: "GET", headers },
	);
	const collectionsList = Array.isArray(collectionsRes)
		? collectionsRes
		: Array.isArray(collectionsRes.collections)
			? collectionsRes.collections
			: [];

	const collectionsWritten: string[] = [];
	for (const entry of collectionsList) {
		const name =
			typeof entry === "string"
				? entry
				: entry && typeof entry === "object" && "name" in entry && typeof entry.name === "string"
					? entry.name
					: undefined;
		if (!name) continue;
		const filePath = join(collectionsDir, `${sanitizeFileSegment(name)}.json`);
		writeFileSync(filePath, `${JSON.stringify(entry, null, 2)}\n`, "utf8");
		collectionsWritten.push(name);
	}

	const secretsRes = await fetchJson<{ secrets?: Array<Record<string, unknown>> }>(
		fetchImpl,
		`${link.url}/_admin/api/secrets?scope=build_public`,
		{ method: "GET", headers },
	);
	const secretsMeta = Array.isArray(secretsRes.secrets)
		? secretsRes.secrets.map(({ value: _omit, ...rest }) => rest)
		: [];
	writeFileSync(
		join(outputDir, "secrets.metadata.json"),
		`${JSON.stringify({ secrets: secretsMeta }, null, 2)}\n`,
		"utf8",
	);

	const flagsRes = await fetchJson<{ flags?: Array<Record<string, unknown>> }>(
		fetchImpl,
		`${link.url}/_admin/api/flags`,
		{ method: "GET", headers },
	);
	const flagsList = Array.isArray(flagsRes.flags) ? flagsRes.flags : [];
	writeFileSync(
		join(outputDir, "flags.json"),
		`${JSON.stringify({ flags: flagsList }, null, 2)}\n`,
		"utf8",
	);

	const i18nRes = await fetchJson<{ namespaces?: unknown[] }>(
		fetchImpl,
		`${link.url}/_admin/api/i18n/namespaces`,
		{ method: "GET", headers },
	);
	const namespaces = Array.isArray(i18nRes.namespaces) ? i18nRes.namespaces : [];
	writeFileSync(
		join(outputDir, "i18n-namespaces.json"),
		`${JSON.stringify({ namespaces }, null, 2)}\n`,
		"utf8",
	);

	return {
		link,
		collectionsWritten,
		secretsCount: secretsMeta.length,
		flagsCount: flagsList.length,
		i18nNamespacesCount: namespaces.length,
		outputDir,
	};
}

function getFlagKey(flag: Record<string, unknown>): string | undefined {
	return typeof flag.key === "string" ? flag.key : undefined;
}

function getPromptIdentity(prompt: Record<string, unknown>): string | undefined {
	if (typeof prompt.slug === "string") return prompt.slug;
	if (typeof prompt.name === "string") return prompt.name;
	if (typeof prompt.id === "string") return prompt.id;
	return undefined;
}

export async function runPromoteCommand(
	cwd: string,
	opts: RunPromoteCommandOptions,
): Promise<PromotionPlan> {
	const link = readLinkConfig(cwd);
	if (!link) {
		throw new Error("Project is not linked. Run `cakebase link` first.");
	}
	const dryRun = opts.dryRun ?? false;
	const fetchImpl = opts.fetchImpl ?? globalThis.fetch.bind(globalThis);

	const fromHeaders = buildHeaders(link, opts.from);
	const toHeaders = buildHeaders(link, opts.to);

	const schemaDiff = await fetchJson<unknown>(
		fetchImpl,
		`${link.url}/_admin/api/branches/diff?a=${encodeURIComponent(opts.from)}&b=${encodeURIComponent(opts.to)}`,
		{ method: "GET", headers: fromHeaders },
	);

	const fromFlagsRes = await fetchJson<{ flags?: Array<Record<string, unknown>> }>(
		fetchImpl,
		`${link.url}/_admin/api/flags`,
		{ method: "GET", headers: fromHeaders },
	);
	const toFlagsRes = await fetchJson<{ flags?: Array<Record<string, unknown>> }>(
		fetchImpl,
		`${link.url}/_admin/api/flags`,
		{ method: "GET", headers: toHeaders },
	);

	const fromFlags = Array.isArray(fromFlagsRes.flags) ? fromFlagsRes.flags : [];
	const toFlagsByKey = new Map<string, Record<string, unknown>>();
	for (const f of Array.isArray(toFlagsRes.flags) ? toFlagsRes.flags : []) {
		const k = getFlagKey(f);
		if (k) toFlagsByKey.set(k, f);
	}

	const flagsToCreate: Array<Record<string, unknown>> = [];
	const flagsToUpdate: Array<Record<string, unknown>> = [];

	for (const flag of fromFlags) {
		const key = getFlagKey(flag);
		if (!key) continue;
		const existing = toFlagsByKey.get(key);
		if (!existing) {
			flagsToCreate.push(flag);
		} else if (JSON.stringify(existing) !== JSON.stringify(flag)) {
			flagsToUpdate.push(flag);
		}
	}

	const fromPromptsRes = await fetchJson<{ prompts?: Array<Record<string, unknown>> }>(
		fetchImpl,
		`${link.url}/v1/ai/prompts`,
		{ method: "GET", headers: fromHeaders },
	);
	const toPromptsRes = await fetchJson<{ prompts?: Array<Record<string, unknown>> }>(
		fetchImpl,
		`${link.url}/v1/ai/prompts`,
		{ method: "GET", headers: toHeaders },
	);

	const fromPrompts = Array.isArray(fromPromptsRes.prompts) ? fromPromptsRes.prompts : [];
	const toPromptsById = new Map<string, Record<string, unknown>>();
	for (const p of Array.isArray(toPromptsRes.prompts) ? toPromptsRes.prompts : []) {
		const id = getPromptIdentity(p);
		if (id) toPromptsById.set(id, p);
	}

	const promptsToSync: Array<Record<string, unknown>> = [];
	for (const prompt of fromPrompts) {
		const id = getPromptIdentity(prompt);
		if (!id) continue;
		const existing = toPromptsById.get(id);
		if (!existing || JSON.stringify(existing) !== JSON.stringify(prompt)) {
			promptsToSync.push(prompt);
		}
	}

	let appliedFlags = 0;
	let appliedPrompts = 0;

	if (!dryRun) {
		const jsonToHeaders = new Headers(toHeaders);
		jsonToHeaders.set("content-type", "application/json");

		for (const flag of [...flagsToCreate, ...flagsToUpdate]) {
			await fetchJson(fetchImpl, `${link.url}/_admin/api/flags`, {
				method: "POST",
				headers: jsonToHeaders,
				body: JSON.stringify(flag),
			});
			appliedFlags += 1;
		}

		for (const prompt of promptsToSync) {
			await fetchJson(fetchImpl, `${link.url}/v1/ai/prompts`, {
				method: "POST",
				headers: jsonToHeaders,
				body: JSON.stringify(prompt),
			});
			appliedPrompts += 1;
		}
	}

	return {
		from: opts.from,
		to: opts.to,
		dryRun,
		schemaDiff,
		flagsToCreate,
		flagsToUpdate,
		promptsToSync,
		applied: {
			flags: appliedFlags,
			prompts: appliedPrompts,
		},
	};
}
