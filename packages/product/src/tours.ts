import { randomUUID } from "node:crypto";
import type { SqlExecutor } from "@cakebase/db";
import { resolveText } from "./i18n.ts";
import { type TargetingSegment, evaluateSegment } from "./targeting.ts";

export type TourProgressStatus = "active" | "completed" | "dismissed";

export interface TourStep {
	id?: string;
	selector?: string;
	titleKey?: string;
	bodyKey?: string;
	title?: string;
	body?: string;
	placement?: string;
	i18nNamespace?: string;
}

export interface LocalizedTourStep extends TourStep {
	title: string;
	body: string;
}

export interface TourDefinition {
	id: string;
	tenantId: string;
	branch: string;
	name: string;
	active: boolean;
	targeting: TargetingSegment;
	steps: TourStep[];
	createdAt: string;
	updatedAt: string;
}

export interface TourProgressRecord {
	tourId: string;
	userId: string;
	tenantId: string;
	branch: string;
	currentStep: number;
	status: TourProgressStatus;
	updatedAt: string;
}

export interface ActiveTour {
	id: string;
	name: string;
	steps: LocalizedTourStep[];
	progress: {
		currentStep: number;
		status: TourProgressStatus;
	};
}

export interface UpsertTourInput {
	id?: string;
	tenantId: string;
	branch: string;
	name: string;
	active?: boolean;
	targeting?: TargetingSegment;
	steps: TourStep[];
}

interface TourRow {
	id: string;
	tenant_id: string;
	branch: string;
	name: string;
	active: number;
	targeting_json: string;
	steps_json: string;
	created_at: string;
	updated_at: string;
}

interface TourProgressRow {
	tour_id: string;
	user_id: string;
	tenant_id: string;
	branch: string;
	current_step: number;
	status: string;
	updated_at: string;
}

function parseJson<T>(raw: string, fallback: T): T {
	try {
		return JSON.parse(raw) as T;
	} catch {
		return fallback;
	}
}

function rowToTour(row: TourRow): TourDefinition {
	return {
		id: row.id,
		tenantId: row.tenant_id,
		branch: row.branch,
		name: row.name,
		active: Number(row.active) !== 0,
		targeting: parseJson<TargetingSegment>(row.targeting_json, { rules: [] }),
		steps: parseJson<TourStep[]>(row.steps_json, []),
		createdAt: row.created_at,
		updatedAt: row.updated_at,
	};
}

export async function initToursTables(conn: SqlExecutor): Promise<void> {
	await conn.execute(`
		CREATE TABLE IF NOT EXISTS _cakebase_tours (
			id VARCHAR(191) NOT NULL PRIMARY KEY,
			tenant_id VARCHAR(191) NOT NULL,
			branch VARCHAR(191) NOT NULL,
			name VARCHAR(191) NOT NULL,
			active INTEGER NOT NULL DEFAULT 1,
			targeting_json TEXT NOT NULL,
			steps_json TEXT NOT NULL,
			created_at VARCHAR(64) NOT NULL,
			updated_at VARCHAR(64) NOT NULL
		)
	`);

	await conn.execute(`
		CREATE TABLE IF NOT EXISTS _cakebase_tour_progress (
			tour_id VARCHAR(191) NOT NULL,
			user_id VARCHAR(191) NOT NULL,
			tenant_id VARCHAR(191) NOT NULL,
			branch VARCHAR(191) NOT NULL,
			current_step INTEGER NOT NULL DEFAULT 0,
			status VARCHAR(32) NOT NULL,
			updated_at VARCHAR(64) NOT NULL,
			PRIMARY KEY (tour_id, user_id, tenant_id, branch)
		)
	`);
}

export async function upsertTour(
	conn: SqlExecutor,
	input: UpsertTourInput,
): Promise<TourDefinition> {
	const id = input.id ?? `tour_${randomUUID()}`;
	const now = new Date().toISOString();
	const activeInt = input.active === false ? 0 : 1;
	const targeting: TargetingSegment = input.targeting ?? { rules: [] };
	const targetingJson = JSON.stringify(targeting);
	const stepsJson = JSON.stringify(input.steps);

	const existing = await conn.query<{ created_at: string }>(
		"SELECT created_at FROM _cakebase_tours WHERE id = ? AND tenant_id = ? AND branch = ?",
		[id, input.tenantId, input.branch],
	);

	let createdAt = now;
	if (existing.rows.length > 0) {
		createdAt = existing.rows[0].created_at;
		await conn.execute(
			`UPDATE _cakebase_tours
			 SET name = ?, active = ?, targeting_json = ?, steps_json = ?, updated_at = ?
			 WHERE id = ? AND tenant_id = ? AND branch = ?`,
			[input.name, activeInt, targetingJson, stepsJson, now, id, input.tenantId, input.branch],
		);
	} else {
		await conn.execute(
			`INSERT INTO _cakebase_tours
			 (id, tenant_id, branch, name, active, targeting_json, steps_json, created_at, updated_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			[
				id,
				input.tenantId,
				input.branch,
				input.name,
				activeInt,
				targetingJson,
				stepsJson,
				createdAt,
				now,
			],
		);
	}

	return {
		id,
		tenantId: input.tenantId,
		branch: input.branch,
		name: input.name,
		active: activeInt !== 0,
		targeting,
		steps: input.steps,
		createdAt,
		updatedAt: now,
	};
}

export async function listTours(
	conn: SqlExecutor,
	tenantId: string,
	branch: string,
): Promise<TourDefinition[]> {
	const res = await conn.query<TourRow>(
		"SELECT * FROM _cakebase_tours WHERE tenant_id = ? AND branch = ? ORDER BY created_at ASC",
		[tenantId, branch],
	);
	return res.rows.map(rowToTour);
}

export async function deleteTour(
	conn: SqlExecutor,
	tenantId: string,
	branch: string,
	id: string,
): Promise<boolean> {
	const res = await conn.execute(
		"DELETE FROM _cakebase_tours WHERE id = ? AND tenant_id = ? AND branch = ?",
		[id, tenantId, branch],
	);
	await conn.execute(
		"DELETE FROM _cakebase_tour_progress WHERE tour_id = ? AND tenant_id = ? AND branch = ?",
		[id, tenantId, branch],
	);
	return res.rowCount > 0;
}

export async function getActiveTours(
	conn: SqlExecutor,
	input: {
		tenantId: string;
		branch: string;
		userId: string;
		locale?: string;
		namespace?: string;
		context?: Record<string, unknown>;
	},
): Promise<ActiveTour[]> {
	const tourRes = await conn.query<TourRow>(
		"SELECT * FROM _cakebase_tours WHERE tenant_id = ? AND branch = ? AND active = 1 ORDER BY created_at ASC",
		[input.tenantId, input.branch],
	);
	const progressRes = await conn.query<TourProgressRow>(
		"SELECT * FROM _cakebase_tour_progress WHERE tenant_id = ? AND branch = ? AND user_id = ?",
		[input.tenantId, input.branch, input.userId],
	);

	const progressByTour = new Map<string, TourProgressRecord>();
	for (const row of progressRes.rows) {
		progressByTour.set(row.tour_id, {
			tourId: row.tour_id,
			userId: row.user_id,
			tenantId: row.tenant_id,
			branch: row.branch,
			currentStep: Number(row.current_step),
			status: row.status as TourProgressStatus,
			updatedAt: row.updated_at,
		});
	}

	const locale = input.locale ?? "en";
	const defaultNamespace = input.namespace ?? "tours";
	const evalContext: Record<string, unknown> = {
		userId: input.userId,
		targetingKey: input.userId,
		...input.context,
	};

	const activeTours: ActiveTour[] = [];
	for (const row of tourRes.rows) {
		const tour = rowToTour(row);
		const progress = progressByTour.get(tour.id);
		if (progress && (progress.status === "completed" || progress.status === "dismissed")) {
			continue;
		}
		if (!evaluateSegment(tour.targeting, tour.id, evalContext)) {
			continue;
		}

		const localizedSteps: LocalizedTourStep[] = [];
		for (const step of tour.steps) {
			const ns = step.i18nNamespace ?? defaultNamespace;
			const title = step.titleKey
				? await resolveText(conn, {
						tenantId: input.tenantId,
						branch: input.branch,
						locale,
						namespace: ns,
						key: step.titleKey,
						fallback: step.title ?? step.titleKey,
					})
				: (step.title ?? "");
			const body = step.bodyKey
				? await resolveText(conn, {
						tenantId: input.tenantId,
						branch: input.branch,
						locale,
						namespace: ns,
						key: step.bodyKey,
						fallback: step.body ?? step.bodyKey,
					})
				: (step.body ?? "");

			localizedSteps.push({
				...step,
				title,
				body,
			});
		}

		activeTours.push({
			id: tour.id,
			name: tour.name,
			steps: localizedSteps,
			progress: {
				currentStep: progress?.currentStep ?? 0,
				status: progress?.status ?? "active",
			},
		});
	}

	return activeTours;
}

export async function recordTourProgress(
	conn: SqlExecutor,
	input: {
		tourId: string;
		userId: string;
		tenantId: string;
		branch: string;
		currentStep: number;
		status: TourProgressStatus;
	},
): Promise<TourProgressRecord> {
	const now = new Date().toISOString();
	const existing = await conn.query<{ tour_id: string }>(
		`SELECT tour_id FROM _cakebase_tour_progress
		 WHERE tour_id = ? AND user_id = ? AND tenant_id = ? AND branch = ?`,
		[input.tourId, input.userId, input.tenantId, input.branch],
	);

	if (existing.rows.length > 0) {
		await conn.execute(
			`UPDATE _cakebase_tour_progress
			 SET current_step = ?, status = ?, updated_at = ?
			 WHERE tour_id = ? AND user_id = ? AND tenant_id = ? AND branch = ?`,
			[
				input.currentStep,
				input.status,
				now,
				input.tourId,
				input.userId,
				input.tenantId,
				input.branch,
			],
		);
	} else {
		await conn.execute(
			`INSERT INTO _cakebase_tour_progress
			 (tour_id, user_id, tenant_id, branch, current_step, status, updated_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?)`,
			[
				input.tourId,
				input.userId,
				input.tenantId,
				input.branch,
				input.currentStep,
				input.status,
				now,
			],
		);
	}

	return {
		tourId: input.tourId,
		userId: input.userId,
		tenantId: input.tenantId,
		branch: input.branch,
		currentStep: input.currentStep,
		status: input.status,
		updatedAt: now,
	};
}
