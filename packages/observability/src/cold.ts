import type { Database } from "bun:sqlite";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ensureObservabilitySchema, type LogEntry } from "./store.ts";

export interface ExportColdArchiveOptions {
	outDir: string;
	branch: string;
	tenantId?: string;
	beforeMs?: number;
	deleteExported?: boolean;
}

export interface ColdArchiveManifest {
	version: 1;
	format: "ndjson.gz";
	engine: "ts-fallback" | "analytics-rs";
	branch: string;
	tenantId: string | null;
	archivePath: string;
	rowCount: number;
	uncompressedBytes: number;
	compressedBytes: number;
	minTsMs: number | null;
	maxTsMs: number | null;
	createdAt: string;
	schema: Array<{ name: string; type: string; nullable: boolean }>;
}

export interface ExportColdArchiveResult {
	archivePath: string;
	manifestPath: string;
	rowCount: number;
	uncompressedBytes: number;
	compressedBytes: number;
	minTsMs: number | null;
	maxTsMs: number | null;
	engine: "ts-fallback" | "analytics-rs";
}

interface LogRow {
	id: string;
	branch: string;
	tenant_id: string;
	service: string;
	level: string;
	status_code: number | null;
	message: string;
	trace_id: string | null;
	span_id: string | null;
	attributes_json: string;
	ts_ms: number;
}

const LOG_PARQUET_SCHEMA: ColdArchiveManifest["schema"] = [
	{ name: "id", type: "utf8", nullable: false },
	{ name: "branch", type: "utf8", nullable: false },
	{ name: "tenantId", type: "utf8", nullable: false },
	{ name: "service", type: "utf8", nullable: false },
	{ name: "level", type: "utf8", nullable: false },
	{ name: "statusCode", type: "int32", nullable: true },
	{ name: "message", type: "utf8", nullable: false },
	{ name: "traceId", type: "utf8", nullable: true },
	{ name: "spanId", type: "utf8", nullable: true },
	{ name: "attributes", type: "json", nullable: false },
	{ name: "tsMs", type: "int64", nullable: false },
];

export function exportColdArchive(
	db: Database,
	options: ExportColdArchiveOptions,
): ExportColdArchiveResult {
	ensureObservabilitySchema(db);
	mkdirSync(options.outDir, { recursive: true });

	const where = ["branch = ?"];
	const params: Array<string | number> = [options.branch];
	if (options.tenantId) {
		where.push("tenant_id = ?");
		params.push(options.tenantId);
	}
	if (typeof options.beforeMs === "number") {
		where.push("ts_ms < ?");
		params.push(Math.floor(options.beforeMs));
	}

	const whereSql = where.join(" AND ");
	const rows = db
		.query<LogRow, Array<string | number>>(
			`SELECT id, branch, tenant_id, service, level, status_code, message, trace_id, span_id, attributes_json, ts_ms
			FROM _cakebase_logs
			WHERE ${whereSql}
			ORDER BY ts_ms ASC`,
		)
		.all(...params);

	let minTsMs: number | null = null;
	let maxTsMs: number | null = null;
	const lines: string[] = [];

	for (const row of rows) {
		if (minTsMs === null || row.ts_ms < minTsMs) minTsMs = row.ts_ms;
		if (maxTsMs === null || row.ts_ms > maxTsMs) maxTsMs = row.ts_ms;
		let attrs: Record<string, unknown> = {};
		try {
			attrs = JSON.parse(row.attributes_json) as Record<string, unknown>;
		} catch {
			attrs = {};
		}
		const entry: LogEntry = {
			id: row.id,
			branch: row.branch,
			tenantId: row.tenant_id,
			service: row.service,
			level: row.level,
			statusCode: row.status_code,
			message: row.message,
			traceId: row.trace_id,
			spanId: row.span_id,
			attributes: attrs,
			tsMs: row.ts_ms,
		};
		lines.push(JSON.stringify(entry));
	}

	const ndjson = lines.length > 0 ? `${lines.join("\n")}\n` : "";
	const rawBytes = new TextEncoder().encode(ndjson);
	const compressed = Bun.gzipSync(rawBytes);

	const stamp = Date.now();
	const safeBranch = options.branch.replace(/[^a-zA-Z0-9_-]/g, "_");
	const baseName = `${safeBranch}-${stamp}`;
	const archivePath = join(options.outDir, `${baseName}.ndjson.gz`);
	const manifestPath = join(options.outDir, `${baseName}.manifest.json`);

	writeFileSync(archivePath, compressed);

	const manifest: ColdArchiveManifest = {
		version: 1,
		format: "ndjson.gz",
		engine: "ts-fallback",
		branch: options.branch,
		tenantId: options.tenantId ?? null,
		archivePath,
		rowCount: rows.length,
		uncompressedBytes: rawBytes.byteLength,
		compressedBytes: compressed.byteLength,
		minTsMs,
		maxTsMs,
		createdAt: new Date().toISOString(),
		schema: LOG_PARQUET_SCHEMA,
	};
	writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));

	if (options.deleteExported && rows.length > 0) {
		db.query(`DELETE FROM _cakebase_logs WHERE ${whereSql}`).run(...params);
	}

	return {
		archivePath,
		manifestPath,
		rowCount: rows.length,
		uncompressedBytes: rawBytes.byteLength,
		compressedBytes: compressed.byteLength,
		minTsMs,
		maxTsMs,
		engine: "ts-fallback",
	};
}

export function loadColdArchive(archivePath: string): LogEntry[] {
	const compressed = readFileSync(archivePath);
	const raw = Bun.gunzipSync(compressed);
	const text = new TextDecoder().decode(raw).trim();
	if (!text) return [];
	return text
		.split("\n")
		.filter((line) => line.trim().length > 0)
		.map((line) => JSON.parse(line) as LogEntry);
}

export function loadColdArchiveManifest(manifestPath: string): ColdArchiveManifest {
	return JSON.parse(readFileSync(manifestPath, "utf8")) as ColdArchiveManifest;
}
