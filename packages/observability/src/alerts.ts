import type { Database } from "bun:sqlite";
import { recordTrappedOutbound, type SqlExecutor } from "@cakebase/db";
import { ensureObservabilitySchema, type LogEntry } from "./store.ts";

export type AlertRuleKind = "stream" | "scheduled_sql";

export interface AlertCondition {
	level?: string;
	statusMin?: number;
	service?: string;
	messageIncludes?: string;
	thresholdCount?: number;
	errorRateMin?: number;
	windowMs?: number;
}

export type AlertAction =
	| { type: "rollback_flag"; flagKey: string }
	| { type: "webhook"; url: string; headers?: Record<string, string> }
	| { type: "slack"; webhookUrl: string; channel?: string }
	| { type: "rpc"; rpcName: string; payload?: Record<string, unknown> };

export interface AlertRule {
	id: string;
	branch: string;
	tenantId: string;
	name: string;
	kind: AlertRuleKind;
	enabled: boolean;
	condition: AlertCondition;
	action: AlertAction;
	cooldownMs: number;
	createdAt: string;
	updatedAt: string;
}

export interface CreateAlertRuleInput {
	id?: string;
	branch: string;
	tenantId: string;
	name: string;
	kind: AlertRuleKind;
	enabled?: boolean;
	condition: AlertCondition;
	action: AlertAction;
	cooldownMs?: number;
}

export interface AlertEvent {
	id: string;
	ruleId: string;
	ruleName: string;
	branch: string;
	tenantId: string;
	actionType: AlertAction["type"];
	status: "triggered" | "trapped" | "error";
	summary: string;
	details: Record<string, unknown>;
	createdAtMs: number;
}

export interface AlertEngineOptions {
	onFlagRollback?: (flagKey: string, branch: string, tenantId: string) => Promise<void> | void;
	onInvokeRpc?: (
		rpcName: string,
		payload: Record<string, unknown>,
		ctx: { branch: string; tenantId: string },
	) => Promise<void> | void;
	getBranchConnection?: (
		branch: string,
	) => Promise<SqlExecutor | undefined> | SqlExecutor | undefined;
	webhookFetch?: (url: string, init: RequestInit) => Promise<Response>;
}

interface AlertRuleRow {
	id: string;
	branch: string;
	tenant_id: string;
	name: string;
	kind: AlertRuleKind;
	enabled: number;
	condition_json: string;
	action_json: string;
	cooldown_ms: number;
	created_at: string;
	updated_at: string;
}

interface AlertEventRow {
	id: string;
	rule_id: string;
	rule_name: string;
	branch: string;
	tenant_id: string;
	action_type: AlertAction["type"];
	status: "triggered" | "trapped" | "error";
	summary: string;
	details_json: string;
	created_at_ms: number;
}

const initializedAlertDbs = new WeakSet<Database>();

export function ensureAlertsSchema(db: Database): void {
	if (initializedAlertDbs.has(db)) return;
	ensureObservabilitySchema(db);
	db.exec(`
		CREATE TABLE IF NOT EXISTS _cakebase_alert_rules (
			id TEXT PRIMARY KEY,
			branch TEXT NOT NULL,
			tenant_id TEXT NOT NULL,
			name TEXT NOT NULL,
			kind TEXT NOT NULL,
			enabled INTEGER NOT NULL DEFAULT 1,
			condition_json TEXT NOT NULL,
			action_json TEXT NOT NULL,
			cooldown_ms INTEGER NOT NULL DEFAULT 60000,
			created_at TEXT NOT NULL,
			updated_at TEXT NOT NULL
		);
		CREATE INDEX IF NOT EXISTS idx_cb_alert_rules_branch_tenant
			ON _cakebase_alert_rules (branch, tenant_id, kind, enabled);

		CREATE TABLE IF NOT EXISTS _cakebase_alert_events (
			id TEXT PRIMARY KEY,
			rule_id TEXT NOT NULL,
			rule_name TEXT NOT NULL,
			branch TEXT NOT NULL,
			tenant_id TEXT NOT NULL,
			action_type TEXT NOT NULL,
			status TEXT NOT NULL,
			summary TEXT NOT NULL,
			details_json TEXT NOT NULL,
			created_at_ms INTEGER NOT NULL
		);
		CREATE INDEX IF NOT EXISTS idx_cb_alert_events_rule_ts
			ON _cakebase_alert_events (rule_id, branch, tenant_id, created_at_ms DESC);
	`);
	initializedAlertDbs.add(db);
}

function mapRuleRow(row: AlertRuleRow): AlertRule {
	return {
		id: row.id,
		branch: row.branch,
		tenantId: row.tenant_id,
		name: row.name,
		kind: row.kind,
		enabled: row.enabled === 1,
		condition: JSON.parse(row.condition_json) as AlertCondition,
		action: JSON.parse(row.action_json) as AlertAction,
		cooldownMs: row.cooldown_ms,
		createdAt: row.created_at,
		updatedAt: row.updated_at,
	};
}

function mapEventRow(row: AlertEventRow): AlertEvent {
	return {
		id: row.id,
		ruleId: row.rule_id,
		ruleName: row.rule_name,
		branch: row.branch,
		tenantId: row.tenant_id,
		actionType: row.action_type,
		status: row.status,
		summary: row.summary,
		details: JSON.parse(row.details_json) as Record<string, unknown>,
		createdAtMs: row.created_at_ms,
	};
}

function matchesLogCondition(entry: LogEntry, cond: AlertCondition): boolean {
	if (cond.level && entry.level.toLowerCase() !== cond.level.toLowerCase()) return false;
	if (typeof cond.statusMin === "number") {
		if (entry.statusCode === null || entry.statusCode < cond.statusMin) return false;
	}
	if (cond.service && entry.service !== cond.service) return false;
	if (cond.messageIncludes && !entry.message.includes(cond.messageIncludes)) return false;
	return true;
}

export class AlertEngine {
	private readonly options: AlertEngineOptions;
	private readonly streamWindows = new Map<string, number[]>();

	constructor(options: AlertEngineOptions = {}) {
		this.options = options;
	}

	createRule(db: Database, input: CreateAlertRuleInput): AlertRule {
		ensureAlertsSchema(db);
		const id = input.id?.trim() || crypto.randomUUID();
		const now = new Date().toISOString();
		const enabled = input.enabled !== false;
		const cooldownMs = Math.max(0, Math.floor(input.cooldownMs ?? 60_000));

		db.query(
			`INSERT INTO _cakebase_alert_rules
				(id, branch, tenant_id, name, kind, enabled, condition_json, action_json, cooldown_ms, created_at, updated_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
			ON CONFLICT(id) DO UPDATE SET
				name = excluded.name,
				kind = excluded.kind,
				enabled = excluded.enabled,
				condition_json = excluded.condition_json,
				action_json = excluded.action_json,
				cooldown_ms = excluded.cooldown_ms,
				updated_at = excluded.updated_at`,
		).run(
			id,
			input.branch,
			input.tenantId,
			input.name,
			input.kind,
			enabled ? 1 : 0,
			JSON.stringify(input.condition),
			JSON.stringify(input.action),
			cooldownMs,
			now,
			now,
		);

		return {
			id,
			branch: input.branch,
			tenantId: input.tenantId,
			name: input.name,
			kind: input.kind,
			enabled,
			condition: input.condition,
			action: input.action,
			cooldownMs,
			createdAt: now,
			updatedAt: now,
		};
	}

	listRules(
		db: Database,
		filter: {
			branch?: string;
			tenantId?: string;
			kind?: AlertRuleKind;
			enabledOnly?: boolean;
		} = {},
	): AlertRule[] {
		ensureAlertsSchema(db);
		const where: string[] = [];
		const params: Array<string | number> = [];
		if (filter.branch) {
			where.push("branch = ?");
			params.push(filter.branch);
		}
		if (filter.tenantId) {
			where.push("tenant_id = ?");
			params.push(filter.tenantId);
		}
		if (filter.kind) {
			where.push("kind = ?");
			params.push(filter.kind);
		}
		if (filter.enabledOnly) {
			where.push("enabled = 1");
		}
		let sql = "SELECT * FROM _cakebase_alert_rules";
		if (where.length > 0) sql += ` WHERE ${where.join(" AND ")}`;
		sql += " ORDER BY updated_at DESC";
		return db
			.query<AlertRuleRow, Array<string | number>>(sql)
			.all(...params)
			.map(mapRuleRow);
	}

	deleteRule(
		db: Database,
		id: string,
		filter: { branch?: string; tenantId?: string } = {},
	): boolean {
		ensureAlertsSchema(db);
		const where = ["id = ?"];
		const params: string[] = [id];
		if (filter.branch) {
			where.push("branch = ?");
			params.push(filter.branch);
		}
		if (filter.tenantId) {
			where.push("tenant_id = ?");
			params.push(filter.tenantId);
		}
		const res = db
			.query(`DELETE FROM _cakebase_alert_rules WHERE ${where.join(" AND ")}`)
			.run(...params);
		return res.changes > 0;
	}

	listEvents(
		db: Database,
		filter: { branch?: string; tenantId?: string; ruleId?: string; limit?: number } = {},
	): AlertEvent[] {
		ensureAlertsSchema(db);
		const where: string[] = [];
		const params: Array<string | number> = [];
		if (filter.branch) {
			where.push("branch = ?");
			params.push(filter.branch);
		}
		if (filter.tenantId) {
			where.push("tenant_id = ?");
			params.push(filter.tenantId);
		}
		if (filter.ruleId) {
			where.push("rule_id = ?");
			params.push(filter.ruleId);
		}
		let sql = "SELECT * FROM _cakebase_alert_events";
		if (where.length > 0) sql += ` WHERE ${where.join(" AND ")}`;
		sql += " ORDER BY created_at_ms DESC LIMIT ?";
		params.push(Math.min(500, Math.max(1, Math.floor(filter.limit ?? 100))));
		return db
			.query<AlertEventRow, Array<string | number>>(sql)
			.all(...params)
			.map(mapEventRow);
	}

	private isInCooldown(
		db: Database,
		rule: AlertRule,
		branch: string,
		tenantId: string,
		nowMs: number,
	): boolean {
		if (rule.cooldownMs <= 0) return false;
		const row = db
			.query<{ created_at_ms: number }, [string, string, string]>(
				`SELECT created_at_ms FROM _cakebase_alert_events
				WHERE rule_id = ? AND branch = ? AND tenant_id = ?
				ORDER BY created_at_ms DESC LIMIT 1`,
			)
			.get(rule.id, branch, tenantId);
		if (!row) return false;
		return nowMs - row.created_at_ms < rule.cooldownMs;
	}

	private async executeAction(
		db: Database,
		rule: AlertRule,
		branch: string,
		tenantId: string,
		summary: string,
		details: Record<string, unknown>,
		nowMs: number,
	): Promise<AlertEvent> {
		let status: AlertEvent["status"] = "triggered";
		const action = rule.action;
		const outDetails: Record<string, unknown> = { ...details };

		try {
			if (action.type === "rollback_flag") {
				if (this.options.onFlagRollback) {
					await this.options.onFlagRollback(action.flagKey, branch, tenantId);
				}
				outDetails.flagKey = action.flagKey;
			} else if (action.type === "rpc") {
				if (this.options.onInvokeRpc) {
					await this.options.onInvokeRpc(action.rpcName, action.payload ?? outDetails, {
						branch,
						tenantId,
					});
				}
				outDetails.rpcName = action.rpcName;
			} else if (action.type === "webhook" || action.type === "slack") {
				const url = action.type === "webhook" ? action.url : action.webhookUrl;
				const bodyPayload: Record<string, unknown> =
					action.type === "slack"
						? {
								text: `[Cakebase Alert] ${rule.name}: ${summary}`,
								channel: action.channel,
								details,
							}
						: { alert: rule.name, ruleId: rule.id, branch, tenantId, summary, details };

				if (branch !== "main") {
					status = "trapped";
					const conn = this.options.getBranchConnection
						? await this.options.getBranchConnection(branch)
						: undefined;
					if (conn) {
						await recordTrappedOutbound(conn, {
							branch,
							tenantId,
							kind: "webhook",
							recipient: url,
							subject: rule.name,
							payload: bodyPayload,
						});
					}
					outDetails.trapped = true;
					outDetails.recipient = url;
				} else {
					const fetchFn = this.options.webhookFetch ?? fetch;
					const headers: Record<string, string> = {
						"Content-Type": "application/json",
						...(action.type === "webhook" ? (action.headers ?? {}) : {}),
					};
					const res = await fetchFn(url, {
						method: "POST",
						headers,
						body: JSON.stringify(bodyPayload),
					});
					outDetails.httpStatus = res.status;
				}
			}
		} catch (err) {
			status = "error";
			outDetails.error = err instanceof Error ? err.message : String(err);
		}

		const event: AlertEvent = {
			id: crypto.randomUUID(),
			ruleId: rule.id,
			ruleName: rule.name,
			branch,
			tenantId,
			actionType: action.type,
			status,
			summary,
			details: outDetails,
			createdAtMs: nowMs,
		};

		db.query(
			`INSERT INTO _cakebase_alert_events
				(id, rule_id, rule_name, branch, tenant_id, action_type, status, summary, details_json, created_at_ms)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		).run(
			event.id,
			event.ruleId,
			event.ruleName,
			event.branch,
			event.tenantId,
			event.actionType,
			event.status,
			event.summary,
			JSON.stringify(event.details),
			event.createdAtMs,
		);

		return event;
	}

	async evaluateLogEntry(db: Database, entry: LogEntry, nowMs = Date.now()): Promise<AlertEvent[]> {
		ensureAlertsSchema(db);
		const rules = this.listRules(db, {
			branch: entry.branch,
			tenantId: entry.tenantId,
			kind: "stream",
			enabledOnly: true,
		});
		const triggered: AlertEvent[] = [];

		for (const rule of rules) {
			if (!matchesLogCondition(entry, rule.condition)) continue;

			const windowMs = Math.max(1_000, rule.condition.windowMs ?? 60_000);
			const threshold = Math.max(1, rule.condition.thresholdCount ?? 1);
			const key = `${rule.id}:${entry.branch}:${entry.tenantId}`;
			const cutoff = nowMs - windowMs;
			const hits = (this.streamWindows.get(key) ?? []).filter((t) => t >= cutoff);
			hits.push(nowMs);
			this.streamWindows.set(key, hits);

			if (hits.length < threshold) continue;
			if (this.isInCooldown(db, rule, entry.branch, entry.tenantId, nowMs)) continue;

			const summary = `Stream rule "${rule.name}" matched (${hits.length}/${threshold} in ${windowMs}ms)`;
			const event = await this.executeAction(
				db,
				rule,
				entry.branch,
				entry.tenantId,
				summary,
				{
					matchCount: hits.length,
					thresholdCount: threshold,
					windowMs,
					sampleLogId: entry.id,
					statusCode: entry.statusCode,
					service: entry.service,
					level: entry.level,
				},
				nowMs,
			);
			triggered.push(event);
		}

		return triggered;
	}

	async evaluateScheduledRules(
		db: Database,
		filter: { branch?: string; tenantId?: string; nowMs?: number } = {},
	): Promise<AlertEvent[]> {
		ensureAlertsSchema(db);
		const nowMs = filter.nowMs ?? Date.now();
		const rules = this.listRules(db, {
			branch: filter.branch,
			tenantId: filter.tenantId,
			kind: "scheduled_sql",
			enabledOnly: true,
		});
		const triggered: AlertEvent[] = [];

		for (const rule of rules) {
			if (this.isInCooldown(db, rule, rule.branch, rule.tenantId, nowMs)) continue;
			const windowMs = Math.max(1_000, rule.condition.windowMs ?? 60_000);
			const sinceMs = nowMs - windowMs;

			const matchWhere = ["branch = ?", "tenant_id = ?", "ts_ms >= ?", "ts_ms <= ?"];
			const matchParams: Array<string | number> = [rule.branch, rule.tenantId, sinceMs, nowMs];

			if (rule.condition.level) {
				matchWhere.push("level = ?");
				matchParams.push(rule.condition.level.toLowerCase());
			}
			if (typeof rule.condition.statusMin === "number") {
				matchWhere.push("status_code >= ?");
				matchParams.push(rule.condition.statusMin);
			}
			if (rule.condition.service) {
				matchWhere.push("service = ?");
				matchParams.push(rule.condition.service);
			}
			if (rule.condition.messageIncludes) {
				matchWhere.push("message LIKE ?");
				matchParams.push(`%${rule.condition.messageIncludes}%`);
			}

			const matchedRow = db
				.query<{ cnt: number }, Array<string | number>>(
					`SELECT COUNT(*) AS cnt FROM _cakebase_logs WHERE ${matchWhere.join(" AND ")}`,
				)
				.get(...matchParams);
			const matchedCount = matchedRow?.cnt ?? 0;

			const totalRow = db
				.query<{ cnt: number }, [string, string, number, number]>(
					`SELECT COUNT(*) AS cnt FROM _cakebase_logs
					WHERE branch = ? AND tenant_id = ? AND ts_ms >= ? AND ts_ms <= ?`,
				)
				.get(rule.branch, rule.tenantId, sinceMs, nowMs);
			const totalCount = totalRow?.cnt ?? 0;
			const errorRate = totalCount > 0 ? matchedCount / totalCount : 0;

			const countThreshold = rule.condition.thresholdCount;
			const rateThreshold = rule.condition.errorRateMin;

			const countExceeded = typeof countThreshold === "number" && matchedCount >= countThreshold;
			const rateExceeded =
				typeof rateThreshold === "number" && totalCount > 0 && errorRate >= rateThreshold;

			if (!countExceeded && !rateExceeded) continue;

			const summary = `Scheduled SQL rule "${rule.name}" matched ${matchedCount}/${totalCount} logs (rate ${(errorRate * 100).toFixed(1)}%)`;
			const event = await this.executeAction(
				db,
				rule,
				rule.branch,
				rule.tenantId,
				summary,
				{
					matchedCount,
					totalCount,
					errorRate: Math.round(errorRate * 10000) / 10000,
					windowMs,
				},
				nowMs,
			);
			triggered.push(event);
		}

		return triggered;
	}
}
