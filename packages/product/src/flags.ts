import { createHash, randomUUID } from "node:crypto";
import type { SqlExecutor } from "@cakebase/db";
import { type TargetingSegment, evaluateSegment } from "./targeting.ts";

export type FlagValueType = "boolean" | "string" | "number" | "json";

export interface FlagDefinition {
	tenantId: string;
	key: string;
	valueType: FlagValueType;
	defaultValue: unknown;
	defaultVariant: string | null;
	segments: TargetingSegment[];
	targetBranch: string | null;
	description: string | null;
	enabled: boolean;
	version: number;
	updatedAt: string;
}

export interface FlagOverride {
	tenantId: string;
	branch: string;
	key: string;
	value: unknown;
	variant: string | null;
	targetBranch: string | null;
	enabled: boolean;
	version: number;
	updatedAt: string;
}

export interface FlagWithOverride extends FlagDefinition {
	override: FlagOverride | null;
}

export interface SetFlagInput {
	tenantId: string;
	key: string;
	valueType?: FlagValueType;
	defaultValue: unknown;
	defaultVariant?: string | null;
	segments?: TargetingSegment[];
	targetBranch?: string | null;
	description?: string | null;
	enabled?: boolean;
}

export interface SetBranchOverrideInput {
	tenantId: string;
	branch: string;
	key: string;
	value: unknown;
	variant?: string | null;
	targetBranch?: string | null;
	enabled?: boolean;
}

export interface OfrepEvaluation {
	key: string;
	value: unknown;
	variant: string;
	reason: "STATIC" | "TARGETING_MATCH" | "BRANCH_OVERRIDE" | "DISABLED" | "DEFAULT";
	metadata?: Record<string, unknown>;
}

export interface RollbackFlagResult {
	key: string;
	branch: string;
	tenantId: string;
	version: number;
	value: unknown;
	enabled: boolean;
	reason: string | null;
}

export interface FlagInvalidationEvent {
	type: "flag_change" | "flag_rollback";
	key: string;
	branch: string;
	tenantId: string;
	version: number;
	reason?: string;
	ts: string;
}

export type FlagInvalidationListener = (event: FlagInvalidationEvent) => void;

export class FlagInvalidationBus {
	private readonly listeners = new Set<FlagInvalidationListener>();

	subscribe(listener: FlagInvalidationListener): () => void {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	}

	emit(event: FlagInvalidationEvent): void {
		for (const listener of this.listeners) {
			try {
				listener(event);
			} catch {
				// Subscriber errors must not break invalidation broadcast.
			}
		}
	}

	createSseResponse(opts?: {
		tenantId?: string;
		branch?: string;
		signal?: AbortSignal;
	}): Response {
		const encoder = new TextEncoder();
		let unsubscribe: (() => void) | null = null;
		let closed = false;

		const stream = new ReadableStream<Uint8Array>({
			start: (controller) => {
				const close = () => {
					if (closed) return;
					closed = true;
					if (unsubscribe) {
						unsubscribe();
						unsubscribe = null;
					}
					try {
						controller.close();
					} catch {
						// Already closed.
					}
				};

				controller.enqueue(encoder.encode(": connected\n\n"));

				unsubscribe = this.subscribe((event) => {
					if (closed) return;
					if (opts?.tenantId && event.tenantId !== opts.tenantId) return;
					if (opts?.branch && event.branch !== opts.branch) return;
					const payload = `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
					try {
						controller.enqueue(encoder.encode(payload));
					} catch {
						close();
					}
				});

				if (opts?.signal) {
					if (opts.signal.aborted) {
						close();
					} else {
						opts.signal.addEventListener("abort", close, { once: true });
					}
				}
			},
			cancel: () => {
				closed = true;
				if (unsubscribe) {
					unsubscribe();
					unsubscribe = null;
				}
			},
		});

		return new Response(stream, {
			status: 200,
			headers: {
				"Content-Type": "text/event-stream; charset=utf-8",
				"Cache-Control": "no-cache, no-transform",
				Connection: "keep-alive",
			},
		});
	}
}

export interface ProductEventRecord {
	id: string;
	tenantId: string;
	branch: string;
	eventName: string;
	userId: string | null;
	sessionId: string | null;
	properties: Record<string, unknown>;
	createdAt: string;
}

export interface TrackEventInput {
	tenantId: string;
	branch: string;
	eventName: string;
	userId?: string | null;
	sessionId?: string | null;
	properties?: Record<string, unknown>;
}

export interface ListEventsFilter {
	tenantId: string;
	branch?: string;
	eventName?: string;
	userId?: string;
	limit?: number;
}

interface FlagRow {
	tenant_id: string;
	flag_key: string;
	value_type: string;
	default_value_json: string;
	default_variant: string | null;
	segments_json: string;
	target_branch: string | null;
	description: string | null;
	enabled: number;
	version: number;
	updated_at: string;
}

interface OverrideRow {
	tenant_id: string;
	branch: string;
	flag_key: string;
	value_json: string;
	variant: string | null;
	target_branch: string | null;
	enabled: number;
	version: number;
	updated_at: string;
}

interface EventRow {
	id: string;
	tenant_id: string;
	branch: string;
	event_name: string;
	user_id: string | null;
	session_id: string | null;
	properties_json: string;
	created_at: string;
}

function inferValueType(value: unknown): FlagValueType {
	if (typeof value === "boolean") return "boolean";
	if (typeof value === "string") return "string";
	if (typeof value === "number") return "number";
	return "json";
}

function parseJson<T>(raw: string, fallback: T): T {
	try {
		return JSON.parse(raw) as T;
	} catch {
		return fallback;
	}
}

function rowToFlag(row: FlagRow): FlagDefinition {
	return {
		tenantId: row.tenant_id,
		key: row.flag_key,
		valueType: (row.value_type as FlagValueType) || "json",
		defaultValue: parseJson<unknown>(row.default_value_json, null),
		defaultVariant: row.default_variant,
		segments: parseJson<TargetingSegment[]>(row.segments_json, []),
		targetBranch: row.target_branch,
		description: row.description,
		enabled: Number(row.enabled) !== 0,
		version: Number(row.version),
		updatedAt: row.updated_at,
	};
}

function rowToOverride(row: OverrideRow): FlagOverride {
	return {
		tenantId: row.tenant_id,
		branch: row.branch,
		key: row.flag_key,
		value: parseJson<unknown>(row.value_json, null),
		variant: row.variant,
		targetBranch: row.target_branch,
		enabled: Number(row.enabled) !== 0,
		version: Number(row.version),
		updatedAt: row.updated_at,
	};
}

function rowToEvent(row: EventRow): ProductEventRecord {
	return {
		id: row.id,
		tenantId: row.tenant_id,
		branch: row.branch,
		eventName: row.event_name,
		userId: row.user_id,
		sessionId: row.session_id,
		properties: parseJson<Record<string, unknown>>(row.properties_json, {}),
		createdAt: row.created_at,
	};
}

function defaultVariantName(value: unknown, explicit: string | null | undefined): string {
	if (explicit) return explicit;
	if (typeof value === "boolean") return value ? "on" : "off";
	if (typeof value === "string") return value;
	if (typeof value === "number") return String(value);
	return "default";
}

export async function initFlagsTables(conn: SqlExecutor): Promise<void> {
	await conn.execute(`
		CREATE TABLE IF NOT EXISTS _cakebase_flags (
			tenant_id VARCHAR(191) NOT NULL,
			flag_key VARCHAR(191) NOT NULL,
			value_type VARCHAR(32) NOT NULL,
			default_value_json TEXT NOT NULL,
			default_variant VARCHAR(191),
			segments_json TEXT NOT NULL,
			target_branch VARCHAR(191),
			description TEXT,
			enabled INTEGER NOT NULL DEFAULT 1,
			version INTEGER NOT NULL DEFAULT 1,
			updated_at VARCHAR(64) NOT NULL,
			PRIMARY KEY (tenant_id, flag_key)
		)
	`);

	await conn.execute(`
		CREATE TABLE IF NOT EXISTS _cakebase_flag_overrides (
			tenant_id VARCHAR(191) NOT NULL,
			branch VARCHAR(191) NOT NULL,
			flag_key VARCHAR(191) NOT NULL,
			value_json TEXT NOT NULL,
			variant VARCHAR(191),
			target_branch VARCHAR(191),
			enabled INTEGER NOT NULL DEFAULT 1,
			version INTEGER NOT NULL DEFAULT 1,
			updated_at VARCHAR(64) NOT NULL,
			PRIMARY KEY (tenant_id, branch, flag_key)
		)
	`);

	await conn.execute(`
		CREATE TABLE IF NOT EXISTS _cakebase_product_events (
			id VARCHAR(191) NOT NULL PRIMARY KEY,
			tenant_id VARCHAR(191) NOT NULL,
			branch VARCHAR(191) NOT NULL,
			event_name VARCHAR(191) NOT NULL,
			user_id VARCHAR(191),
			session_id VARCHAR(191),
			properties_json TEXT NOT NULL,
			created_at VARCHAR(64) NOT NULL
		)
	`);
}

export async function setFlag(
	conn: SqlExecutor,
	input: SetFlagInput,
	bus?: FlagInvalidationBus,
): Promise<FlagDefinition> {
	const now = new Date().toISOString();
	const valueType = input.valueType ?? inferValueType(input.defaultValue);
	const valueJson = JSON.stringify(input.defaultValue);
	const segmentsJson = JSON.stringify(input.segments ?? []);
	const enabledInt = input.enabled === false ? 0 : 1;

	const existing = await conn.query<FlagRow>(
		"SELECT version FROM _cakebase_flags WHERE tenant_id = ? AND flag_key = ?",
		[input.tenantId, input.key],
	);

	let version = 1;
	if (existing.rows.length > 0) {
		version = Number(existing.rows[0].version) + 1;
		await conn.execute(
			`UPDATE _cakebase_flags
			 SET value_type = ?, default_value_json = ?, default_variant = ?, segments_json = ?,
			     target_branch = ?, description = ?, enabled = ?, version = ?, updated_at = ?
			 WHERE tenant_id = ? AND flag_key = ?`,
			[
				valueType,
				valueJson,
				input.defaultVariant ?? null,
				segmentsJson,
				input.targetBranch ?? null,
				input.description ?? null,
				enabledInt,
				version,
				now,
				input.tenantId,
				input.key,
			],
		);
	} else {
		await conn.execute(
			`INSERT INTO _cakebase_flags
			 (tenant_id, flag_key, value_type, default_value_json, default_variant, segments_json,
			  target_branch, description, enabled, version, updated_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			[
				input.tenantId,
				input.key,
				valueType,
				valueJson,
				input.defaultVariant ?? null,
				segmentsJson,
				input.targetBranch ?? null,
				input.description ?? null,
				enabledInt,
				version,
				now,
			],
		);
	}

	bus?.emit({
		type: "flag_change",
		key: input.key,
		branch: "main",
		tenantId: input.tenantId,
		version,
		ts: now,
	});

	return {
		tenantId: input.tenantId,
		key: input.key,
		valueType,
		defaultValue: input.defaultValue,
		defaultVariant: input.defaultVariant ?? null,
		segments: input.segments ?? [],
		targetBranch: input.targetBranch ?? null,
		description: input.description ?? null,
		enabled: enabledInt !== 0,
		version,
		updatedAt: now,
	};
}

export async function setBranchFlagOverride(
	conn: SqlExecutor,
	input: SetBranchOverrideInput,
	bus?: FlagInvalidationBus,
): Promise<FlagOverride> {
	const now = new Date().toISOString();
	const valueJson = JSON.stringify(input.value);
	const enabledInt = input.enabled === false ? 0 : 1;

	const existing = await conn.query<{ version: number }>(
		"SELECT version FROM _cakebase_flag_overrides WHERE tenant_id = ? AND branch = ? AND flag_key = ?",
		[input.tenantId, input.branch, input.key],
	);

	let version = 1;
	if (existing.rows.length > 0) {
		version = Number(existing.rows[0].version) + 1;
		await conn.execute(
			`UPDATE _cakebase_flag_overrides
			 SET value_json = ?, variant = ?, target_branch = ?, enabled = ?, version = ?, updated_at = ?
			 WHERE tenant_id = ? AND branch = ? AND flag_key = ?`,
			[
				valueJson,
				input.variant ?? null,
				input.targetBranch ?? null,
				enabledInt,
				version,
				now,
				input.tenantId,
				input.branch,
				input.key,
			],
		);
	} else {
		await conn.execute(
			`INSERT INTO _cakebase_flag_overrides
			 (tenant_id, branch, flag_key, value_json, variant, target_branch, enabled, version, updated_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			[
				input.tenantId,
				input.branch,
				input.key,
				valueJson,
				input.variant ?? null,
				input.targetBranch ?? null,
				enabledInt,
				version,
				now,
			],
		);
	}

	bus?.emit({
		type: "flag_change",
		key: input.key,
		branch: input.branch,
		tenantId: input.tenantId,
		version,
		ts: now,
	});

	return {
		tenantId: input.tenantId,
		branch: input.branch,
		key: input.key,
		value: input.value,
		variant: input.variant ?? null,
		targetBranch: input.targetBranch ?? null,
		enabled: enabledInt !== 0,
		version,
		updatedAt: now,
	};
}

export async function listFlags(
	conn: SqlExecutor,
	tenantId: string,
	branch?: string,
): Promise<FlagWithOverride[]> {
	const flagRes = await conn.query<FlagRow>(
		"SELECT * FROM _cakebase_flags WHERE tenant_id = ? ORDER BY flag_key ASC",
		[tenantId],
	);
	const overridesByKey = new Map<string, FlagOverride>();
	if (branch) {
		const ovRes = await conn.query<OverrideRow>(
			"SELECT * FROM _cakebase_flag_overrides WHERE tenant_id = ? AND branch = ?",
			[tenantId, branch],
		);
		for (const row of ovRes.rows) {
			overridesByKey.set(row.flag_key, rowToOverride(row));
		}
	}

	return flagRes.rows.map((row) => {
		const flag = rowToFlag(row);
		return {
			...flag,
			override: overridesByKey.get(flag.key) ?? null,
		};
	});
}

export async function deleteFlag(
	conn: SqlExecutor,
	tenantId: string,
	key: string,
	branch?: string,
	bus?: FlagInvalidationBus,
): Promise<boolean> {
	const now = new Date().toISOString();
	if (branch && branch !== "main") {
		const res = await conn.execute(
			"DELETE FROM _cakebase_flag_overrides WHERE tenant_id = ? AND branch = ? AND flag_key = ?",
			[tenantId, branch, key],
		);
		if (res.rowCount > 0) {
			bus?.emit({
				type: "flag_change",
				key,
				branch,
				tenantId,
				version: 0,
				ts: now,
			});
			return true;
		}
		return false;
	}

	const res = await conn.execute(
		"DELETE FROM _cakebase_flags WHERE tenant_id = ? AND flag_key = ?",
		[tenantId, key],
	);
	await conn.execute(
		"DELETE FROM _cakebase_flag_overrides WHERE tenant_id = ? AND flag_key = ?",
		[tenantId, key],
	);
	if (res.rowCount > 0) {
		bus?.emit({
			type: "flag_change",
			key,
			branch: "main",
			tenantId,
			version: 0,
			ts: now,
		});
		return true;
	}
	return false;
}

function evaluateFlagRecord(
	flag: FlagDefinition | null,
	override: FlagOverride | null,
	context: Record<string, unknown>,
): OfrepEvaluation | null {
	if (!flag && !override) {
		return null;
	}

	if (override) {
		const key = override.key;
		const variant = defaultVariantName(override.value, override.variant);
		const metadata = override.targetBranch ? { targetBranch: override.targetBranch } : undefined;
		if (!override.enabled) {
			return {
				key,
				value: override.value,
				variant,
				reason: "DISABLED",
				metadata,
			};
		}
		return {
			key,
			value: override.value,
			variant,
			reason: "BRANCH_OVERRIDE",
			metadata,
		};
	}

	if (!flag) {
		return null;
	}

	if (!flag.enabled) {
		return {
			key: flag.key,
			value: flag.defaultValue,
			variant: defaultVariantName(flag.defaultValue, flag.defaultVariant),
			reason: "DISABLED",
		};
	}

	for (const segment of flag.segments) {
		if (evaluateSegment(segment, flag.key, context)) {
			const value = segment.variant !== undefined ? segment.variant : flag.defaultValue;
			const variant =
				typeof segment.variant === "string"
					? segment.variant
					: segment.variant !== undefined
						? JSON.stringify(segment.variant)
						: defaultVariantName(value, flag.defaultVariant);
			const targetBranch = segment.branch ?? flag.targetBranch ?? undefined;
			return {
				key: flag.key,
				value,
				variant,
				reason: "TARGETING_MATCH",
				metadata: targetBranch ? { targetBranch } : undefined,
			};
		}
	}

	return {
		key: flag.key,
		value: flag.defaultValue,
		variant: defaultVariantName(flag.defaultValue, flag.defaultVariant),
		reason: "STATIC",
		metadata: flag.targetBranch ? { targetBranch: flag.targetBranch } : undefined,
	};
}

export async function evaluateFlag(
	conn: SqlExecutor,
	input: {
		tenantId: string;
		branch: string;
		key: string;
		context?: Record<string, unknown>;
	},
): Promise<OfrepEvaluation | null> {
	const flagRes = await conn.query<FlagRow>(
		"SELECT * FROM _cakebase_flags WHERE tenant_id = ? AND flag_key = ?",
		[input.tenantId, input.key],
	);
	const ovRes = await conn.query<OverrideRow>(
		"SELECT * FROM _cakebase_flag_overrides WHERE tenant_id = ? AND branch = ? AND flag_key = ?",
		[input.tenantId, input.branch, input.key],
	);

	const flag = flagRes.rows.length > 0 ? rowToFlag(flagRes.rows[0]) : null;
	const override = ovRes.rows.length > 0 ? rowToOverride(ovRes.rows[0]) : null;

	return evaluateFlagRecord(flag, override, input.context ?? {});
}

export async function computeFlagsEtag(
	conn: SqlExecutor,
	tenantId: string,
	branch: string,
): Promise<string> {
	const flagRes = await conn.query<FlagRow>(
		"SELECT flag_key, version, updated_at, enabled, default_value_json, segments_json FROM _cakebase_flags WHERE tenant_id = ? ORDER BY flag_key ASC",
		[tenantId],
	);
	const ovRes = await conn.query<OverrideRow>(
		"SELECT flag_key, version, updated_at, enabled, value_json FROM _cakebase_flag_overrides WHERE tenant_id = ? AND branch = ? ORDER BY flag_key ASC",
		[tenantId, branch],
	);

	const payload = JSON.stringify({
		tenantId,
		branch,
		flags: flagRes.rows.map((r) => [
			r.flag_key,
			Number(r.version),
			Number(r.enabled),
			r.default_value_json,
			r.segments_json,
		]),
		overrides: ovRes.rows.map((r) => [
			r.flag_key,
			Number(r.version),
			Number(r.enabled),
			r.value_json,
		]),
	});
	const hash = createHash("sha256").update(payload).digest("hex");
	return `"${hash}"`;
}

export async function evaluateAllFlags(
	conn: SqlExecutor,
	input: {
		tenantId: string;
		branch: string;
		context?: Record<string, unknown>;
	},
): Promise<{ flags: OfrepEvaluation[]; etag: string }> {
	const context = input.context ?? {};
	const flagRes = await conn.query<FlagRow>(
		"SELECT * FROM _cakebase_flags WHERE tenant_id = ? ORDER BY flag_key ASC",
		[input.tenantId],
	);
	const ovRes = await conn.query<OverrideRow>(
		"SELECT * FROM _cakebase_flag_overrides WHERE tenant_id = ? AND branch = ? ORDER BY flag_key ASC",
		[input.tenantId, input.branch],
	);

	const flagsByKey = new Map<string, FlagDefinition>();
	for (const row of flagRes.rows) {
		flagsByKey.set(row.flag_key, rowToFlag(row));
	}
	const overridesByKey = new Map<string, FlagOverride>();
	for (const row of ovRes.rows) {
		overridesByKey.set(row.flag_key, rowToOverride(row));
	}

	const allKeys = Array.from(
		new Set([...flagsByKey.keys(), ...overridesByKey.keys()]),
	).sort();

	const flags: OfrepEvaluation[] = [];
	for (const key of allKeys) {
		const ev = evaluateFlagRecord(
			flagsByKey.get(key) ?? null,
			overridesByKey.get(key) ?? null,
			context,
		);
		if (ev) flags.push(ev);
	}

	const etag = await computeFlagsEtag(conn, input.tenantId, input.branch);
	return { flags, etag };
}

export async function rollbackFlag(
	conn: SqlExecutor,
	key: string,
	branch: string,
	tenantId: string,
	reason?: string,
	bus?: FlagInvalidationBus,
): Promise<RollbackFlagResult> {
	const now = new Date().toISOString();

	const existingOverride = await conn.query<OverrideRow>(
		"SELECT * FROM _cakebase_flag_overrides WHERE tenant_id = ? AND branch = ? AND flag_key = ?",
		[tenantId, branch, key],
	);

	if (branch !== "main" || existingOverride.rows.length > 0) {
		const existingBase = await conn.query<FlagRow>(
			"SELECT * FROM _cakebase_flags WHERE tenant_id = ? AND flag_key = ?",
			[tenantId, key],
		);
		const isBoolean =
			existingOverride.rows.length > 0
				? typeof parseJson<unknown>(existingOverride.rows[0].value_json, null) === "boolean"
				: existingBase.rows.length > 0
					? existingBase.rows[0].value_type === "boolean"
					: true;

		const nextValue = isBoolean
			? false
			: existingOverride.rows.length > 0
				? parseJson<unknown>(existingOverride.rows[0].value_json, null)
				: existingBase.rows.length > 0
					? parseJson<unknown>(existingBase.rows[0].default_value_json, null)
					: false;
		const nextEnabled = isBoolean ? 1 : 0;
		const nextVersion =
			existingOverride.rows.length > 0 ? Number(existingOverride.rows[0].version) + 1 : 1;

		if (existingOverride.rows.length > 0) {
			await conn.execute(
				`UPDATE _cakebase_flag_overrides
				 SET value_json = ?, variant = ?, enabled = ?, version = ?, updated_at = ?
				 WHERE tenant_id = ? AND branch = ? AND flag_key = ?`,
				[
					JSON.stringify(nextValue),
					isBoolean ? "off" : existingOverride.rows[0].variant,
					nextEnabled,
					nextVersion,
					now,
					tenantId,
					branch,
					key,
				],
			);
		} else {
			await conn.execute(
				`INSERT INTO _cakebase_flag_overrides
				 (tenant_id, branch, flag_key, value_json, variant, target_branch, enabled, version, updated_at)
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
				[
					tenantId,
					branch,
					key,
					JSON.stringify(nextValue),
					isBoolean ? "off" : null,
					null,
					nextEnabled,
					nextVersion,
					now,
				],
			);
		}

		bus?.emit({
			type: "flag_rollback",
			key,
			branch,
			tenantId,
			version: nextVersion,
			reason,
			ts: now,
		});

		return {
			key,
			branch,
			tenantId,
			version: nextVersion,
			value: nextValue,
			enabled: nextEnabled !== 0,
			reason: reason ?? null,
		};
	}

	const existingBase = await conn.query<FlagRow>(
		"SELECT * FROM _cakebase_flags WHERE tenant_id = ? AND flag_key = ?",
		[tenantId, key],
	);

	if (existingBase.rows.length === 0) {
		await conn.execute(
			`INSERT INTO _cakebase_flags
			 (tenant_id, flag_key, value_type, default_value_json, default_variant, segments_json,
			  target_branch, description, enabled, version, updated_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			[tenantId, key, "boolean", "false", "off", "[]", null, null, 1, 1, now],
		);
		bus?.emit({
			type: "flag_rollback",
			key,
			branch: "main",
			tenantId,
			version: 1,
			reason,
			ts: now,
		});
		return {
			key,
			branch: "main",
			tenantId,
			version: 1,
			value: false,
			enabled: true,
			reason: reason ?? null,
		};
	}

	const row = existingBase.rows[0];
	const isBoolean = row.value_type === "boolean";
	const nextValue = isBoolean ? false : parseJson<unknown>(row.default_value_json, null);
	const nextEnabled = isBoolean ? 1 : 0;
	const nextVersion = Number(row.version) + 1;

	await conn.execute(
		`UPDATE _cakebase_flags
		 SET default_value_json = ?, default_variant = ?, enabled = ?, version = ?, updated_at = ?
		 WHERE tenant_id = ? AND flag_key = ?`,
		[
			JSON.stringify(nextValue),
			isBoolean ? "off" : row.default_variant,
			nextEnabled,
			nextVersion,
			now,
			tenantId,
			key,
		],
	);

	bus?.emit({
		type: "flag_rollback",
		key,
		branch: "main",
		tenantId,
		version: nextVersion,
		reason,
		ts: now,
	});

	return {
		key,
		branch: "main",
		tenantId,
		version: nextVersion,
		value: nextValue,
		enabled: nextEnabled !== 0,
		reason: reason ?? null,
	};
}

export async function resolveCohortBranch(
	conn: SqlExecutor,
	req: Request,
	context?: Record<string, unknown>,
	tenantId = "default",
): Promise<string | null> {
	const headerCohort = req.headers.get("x-cakebase-cohort");
	const headerTenant = req.headers.get("x-cakebase-tenant");
	const effectiveTenant = tenantId || headerTenant || "default";
	const effectiveContext: Record<string, unknown> = { ...context };
	if (headerCohort && effectiveContext.cohort === undefined) {
		effectiveContext.cohort = headerCohort;
	}

	const flagRes = await conn.query<FlagRow>(
		"SELECT * FROM _cakebase_flags WHERE tenant_id = ? AND enabled = 1 ORDER BY flag_key ASC",
		[effectiveTenant],
	);

	for (const row of flagRes.rows) {
		const flag = rowToFlag(row);
		for (const segment of flag.segments) {
			if (segment.branch && evaluateSegment(segment, flag.key, effectiveContext)) {
				return segment.branch;
			}
		}
		if (flag.targetBranch) {
			if (flag.segments.length > 0) {
				if (flag.segments.some((s) => evaluateSegment(s, flag.key, effectiveContext))) {
					return flag.targetBranch;
				}
			} else if (
				effectiveContext.cohort === flag.targetBranch ||
				flag.defaultValue === true
			) {
				return flag.targetBranch;
			}
		}
	}

	return null;
}

export async function trackEvent(
	conn: SqlExecutor,
	input: TrackEventInput,
): Promise<ProductEventRecord> {
	const id = `evt_${randomUUID()}`;
	const now = new Date().toISOString();
	const properties = input.properties ?? {};

	await conn.execute(
		`INSERT INTO _cakebase_product_events
		 (id, tenant_id, branch, event_name, user_id, session_id, properties_json, created_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
		[
			id,
			input.tenantId,
			input.branch,
			input.eventName,
			input.userId ?? null,
			input.sessionId ?? null,
			JSON.stringify(properties),
			now,
		],
	);

	return {
		id,
		tenantId: input.tenantId,
		branch: input.branch,
		eventName: input.eventName,
		userId: input.userId ?? null,
		sessionId: input.sessionId ?? null,
		properties,
		createdAt: now,
	};
}

export async function listEvents(
	conn: SqlExecutor,
	filter: ListEventsFilter,
): Promise<ProductEventRecord[]> {
	const clauses: string[] = ["tenant_id = ?"];
	const params: unknown[] = [filter.tenantId];

	if (filter.branch) {
		clauses.push("branch = ?");
		params.push(filter.branch);
	}
	if (filter.eventName) {
		clauses.push("event_name = ?");
		params.push(filter.eventName);
	}
	if (filter.userId) {
		clauses.push("user_id = ?");
		params.push(filter.userId);
	}

	const limit = Math.max(1, Math.min(filter.limit ?? 100, 1000));
	params.push(limit);

	const res = await conn.query<EventRow>(
		`SELECT * FROM _cakebase_product_events
		 WHERE ${clauses.join(" AND ")}
		 ORDER BY created_at DESC
		 LIMIT ?`,
		params,
	);
	return res.rows.map(rowToEvent);
}
