import { createHash } from "node:crypto";
import type { SqlExecutor } from "@cakebase/db";

export interface I18nBundleRecord {
	tenantId: string;
	branch: string;
	locale: string;
	namespace: string;
	entries: Record<string, string>;
	version: number;
	updatedAt: string;
}

export interface ResolvedI18nBundle {
	tenantId: string;
	branch: string;
	locale: string;
	namespace: string;
	fallbackChain: string[];
	entries: Record<string, string>;
	etag: string;
}

export interface SetI18nBundleInput {
	tenantId: string;
	branch: string;
	locale: string;
	namespace: string;
	entries: Record<string, string>;
}

export interface MissingI18nKeyRecord {
	tenantId: string;
	branch: string;
	locale: string;
	namespace: string;
	key: string;
	seenCount: number;
	lastSeenAt: string;
}

interface BundleRow {
	tenant_id: string;
	branch: string;
	locale: string;
	namespace: string;
	entries_json: string;
	version: number;
	updated_at: string;
}

interface MissingRow {
	tenant_id: string;
	branch: string;
	locale: string;
	namespace: string;
	missing_key: string;
	seen_count: number;
	last_seen_at: string;
}

function parseEntries(raw: string): Record<string, string> {
	try {
		const parsed = JSON.parse(raw) as unknown;
		if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
			return parsed as Record<string, string>;
		}
		return {};
	} catch {
		return {};
	}
}

/**
 * Builds an ordered locale fallback chain from most-specific to default.
 * Example: buildLocaleFallbackChain("fr-CA") -> ["fr-CA", "fr", "en"].
 */
export function buildLocaleFallbackChain(locale: string, defaultLocale = "en"): string[] {
	const chain: string[] = [];
	const pushUnique = (tag: string) => {
		const trimmed = tag.trim();
		if (trimmed && !chain.includes(trimmed)) {
			chain.push(trimmed);
		}
	};

	const normalized = locale.replace(/_/g, "-").trim();
	if (normalized) {
		const parts = normalized.split("-").filter(Boolean);
		for (let i = parts.length; i >= 1; i--) {
			pushUnique(parts.slice(0, i).join("-"));
		}
	}

	if (defaultLocale) {
		pushUnique(defaultLocale.replace(/_/g, "-"));
	}

	return chain;
}

export async function initI18nTables(conn: SqlExecutor): Promise<void> {
	await conn.execute(`
		CREATE TABLE IF NOT EXISTS _cakebase_i18n_bundles (
			tenant_id VARCHAR(191) NOT NULL,
			branch VARCHAR(191) NOT NULL,
			locale VARCHAR(32) NOT NULL,
			namespace VARCHAR(191) NOT NULL,
			entries_json TEXT NOT NULL,
			version INTEGER NOT NULL DEFAULT 1,
			updated_at VARCHAR(64) NOT NULL,
			PRIMARY KEY (tenant_id, branch, locale, namespace)
		)
	`);

	await conn.execute(`
		CREATE TABLE IF NOT EXISTS _cakebase_i18n_missing (
			tenant_id VARCHAR(191) NOT NULL,
			branch VARCHAR(191) NOT NULL,
			locale VARCHAR(32) NOT NULL,
			namespace VARCHAR(191) NOT NULL,
			missing_key VARCHAR(191) NOT NULL,
			seen_count INTEGER NOT NULL DEFAULT 1,
			last_seen_at VARCHAR(64) NOT NULL,
			PRIMARY KEY (tenant_id, branch, locale, namespace, missing_key)
		)
	`);
}

export async function setI18nBundle(
	conn: SqlExecutor,
	input: SetI18nBundleInput,
): Promise<I18nBundleRecord> {
	const now = new Date().toISOString();
	const entriesJson = JSON.stringify(input.entries);

	const existing = await conn.query<{ version: number }>(
		`SELECT version FROM _cakebase_i18n_bundles
		 WHERE tenant_id = ? AND branch = ? AND locale = ? AND namespace = ?`,
		[input.tenantId, input.branch, input.locale, input.namespace],
	);

	let version = 1;
	if (existing.rows.length > 0) {
		version = Number(existing.rows[0].version) + 1;
		await conn.execute(
			`UPDATE _cakebase_i18n_bundles
			 SET entries_json = ?, version = ?, updated_at = ?
			 WHERE tenant_id = ? AND branch = ? AND locale = ? AND namespace = ?`,
			[entriesJson, version, now, input.tenantId, input.branch, input.locale, input.namespace],
		);
	} else {
		await conn.execute(
			`INSERT INTO _cakebase_i18n_bundles
			 (tenant_id, branch, locale, namespace, entries_json, version, updated_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?)`,
			[
				input.tenantId,
				input.branch,
				input.locale,
				input.namespace,
				entriesJson,
				version,
				now,
			],
		);
	}

	return {
		tenantId: input.tenantId,
		branch: input.branch,
		locale: input.locale,
		namespace: input.namespace,
		entries: input.entries,
		version,
		updatedAt: now,
	};
}

export async function getI18nBundle(
	conn: SqlExecutor,
	input: {
		tenantId: string;
		branch: string;
		locale: string;
		namespace: string;
		defaultLocale?: string;
	},
): Promise<ResolvedI18nBundle> {
	const fallbackChain = buildLocaleFallbackChain(input.locale, input.defaultLocale ?? "en");
	const placeholders = fallbackChain.map(() => "?").join(", ");

	const res = await conn.query<BundleRow>(
		`SELECT * FROM _cakebase_i18n_bundles
		 WHERE tenant_id = ? AND branch = ? AND namespace = ? AND locale IN (${placeholders})`,
		[input.tenantId, input.branch, input.namespace, ...fallbackChain],
	);

	const byLocale = new Map<string, BundleRow>();
	for (const row of res.rows) {
		byLocale.set(row.locale, row);
	}

	// Merge from least-specific to most-specific so more specific locales win.
	const merged: Record<string, string> = {};
	const versions: Array<[string, number]> = [];
	for (let i = fallbackChain.length - 1; i >= 0; i--) {
		const loc = fallbackChain[i];
		const row = byLocale.get(loc);
		if (!row) continue;
		versions.push([loc, Number(row.version)]);
		Object.assign(merged, parseEntries(row.entries_json));
	}

	const hash = createHash("sha256")
		.update(
			JSON.stringify({
				tenantId: input.tenantId,
				branch: input.branch,
				locale: input.locale,
				namespace: input.namespace,
				versions,
				entries: merged,
			}),
		)
		.digest("hex");

	return {
		tenantId: input.tenantId,
		branch: input.branch,
		locale: input.locale,
		namespace: input.namespace,
		fallbackChain,
		entries: merged,
		etag: `"${hash}"`,
	};
}

export async function listI18nNamespaces(
	conn: SqlExecutor,
	tenantId: string,
	branch: string,
): Promise<Array<{ namespace: string; locales: string[] }>> {
	const res = await conn.query<{ namespace: string; locale: string }>(
		`SELECT DISTINCT namespace, locale FROM _cakebase_i18n_bundles
		 WHERE tenant_id = ? AND branch = ?
		 ORDER BY namespace ASC, locale ASC`,
		[tenantId, branch],
	);

	const grouped = new Map<string, string[]>();
	for (const row of res.rows) {
		const list = grouped.get(row.namespace) ?? [];
		list.push(row.locale);
		grouped.set(row.namespace, list);
	}

	return Array.from(grouped.entries()).map(([namespace, locales]) => ({
		namespace,
		locales,
	}));
}

export async function recordMissingI18nKey(
	conn: SqlExecutor,
	input: {
		tenantId: string;
		branch: string;
		locale: string;
		namespace: string;
		key: string;
	},
): Promise<MissingI18nKeyRecord> {
	const now = new Date().toISOString();
	const existing = await conn.query<{ seen_count: number }>(
		`SELECT seen_count FROM _cakebase_i18n_missing
		 WHERE tenant_id = ? AND branch = ? AND locale = ? AND namespace = ? AND missing_key = ?`,
		[input.tenantId, input.branch, input.locale, input.namespace, input.key],
	);

	let seenCount = 1;
	if (existing.rows.length > 0) {
		seenCount = Number(existing.rows[0].seen_count) + 1;
		await conn.execute(
			`UPDATE _cakebase_i18n_missing
			 SET seen_count = ?, last_seen_at = ?
			 WHERE tenant_id = ? AND branch = ? AND locale = ? AND namespace = ? AND missing_key = ?`,
			[
				seenCount,
				now,
				input.tenantId,
				input.branch,
				input.locale,
				input.namespace,
				input.key,
			],
		);
	} else {
		await conn.execute(
			`INSERT INTO _cakebase_i18n_missing
			 (tenant_id, branch, locale, namespace, missing_key, seen_count, last_seen_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?)`,
			[input.tenantId, input.branch, input.locale, input.namespace, input.key, seenCount, now],
		);
	}

	return {
		tenantId: input.tenantId,
		branch: input.branch,
		locale: input.locale,
		namespace: input.namespace,
		key: input.key,
		seenCount,
		lastSeenAt: now,
	};
}

export async function listMissingI18nKeys(
	conn: SqlExecutor,
	tenantId: string,
	branch: string,
	locale?: string,
	namespace?: string,
): Promise<MissingI18nKeyRecord[]> {
	const clauses: string[] = ["tenant_id = ?", "branch = ?"];
	const params: unknown[] = [tenantId, branch];
	if (locale) {
		clauses.push("locale = ?");
		params.push(locale);
	}
	if (namespace) {
		clauses.push("namespace = ?");
		params.push(namespace);
	}

	const res = await conn.query<MissingRow>(
		`SELECT * FROM _cakebase_i18n_missing
		 WHERE ${clauses.join(" AND ")}
		 ORDER BY seen_count DESC, last_seen_at DESC`,
		params,
	);

	return res.rows.map((row) => ({
		tenantId: row.tenant_id,
		branch: row.branch,
		locale: row.locale,
		namespace: row.namespace,
		key: row.missing_key,
		seenCount: Number(row.seen_count),
		lastSeenAt: row.last_seen_at,
	}));
}

export async function resolveText(
	conn: SqlExecutor,
	input: {
		tenantId: string;
		branch: string;
		locale: string;
		namespace: string;
		key: string;
		fallback?: string;
		defaultLocale?: string;
	},
): Promise<string> {
	const bundle = await getI18nBundle(conn, {
		tenantId: input.tenantId,
		branch: input.branch,
		locale: input.locale,
		namespace: input.namespace,
		defaultLocale: input.defaultLocale,
	});
	const found = bundle.entries[input.key];
	if (found !== undefined) {
		return found;
	}
	return input.fallback ?? input.key;
}
