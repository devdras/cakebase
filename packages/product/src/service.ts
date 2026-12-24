import type { SqlExecutor } from "@cakebase/db";
import {
	type FlagDefinition,
	FlagInvalidationBus,
	type FlagOverride,
	type FlagWithOverride,
	type ListEventsFilter,
	type OfrepEvaluation,
	type ProductEventRecord,
	type RollbackFlagResult,
	type SetBranchOverrideInput,
	type SetFlagInput,
	type TrackEventInput,
	computeFlagsEtag,
	deleteFlag,
	evaluateAllFlags,
	evaluateFlag,
	initFlagsTables,
	listEvents,
	listFlags,
	resolveCohortBranch,
	rollbackFlag,
	setBranchFlagOverride,
	setFlag,
	trackEvent,
} from "./flags.ts";
import {
	type I18nBundleRecord,
	type MissingI18nKeyRecord,
	type ResolvedI18nBundle,
	type SetI18nBundleInput,
	getI18nBundle,
	initI18nTables,
	listI18nNamespaces,
	listMissingI18nKeys,
	recordMissingI18nKey,
	resolveText,
	setI18nBundle,
} from "./i18n.ts";
import {
	type ActiveTour,
	type TourDefinition,
	type TourProgressRecord,
	type TourProgressStatus,
	type UpsertTourInput,
	deleteTour,
	getActiveTours,
	initToursTables,
	listTours,
	recordTourProgress,
	upsertTour,
} from "./tours.ts";

export class ProductService {
	readonly invalidationBus = new FlagInvalidationBus();

	async init(conn: SqlExecutor): Promise<void> {
		await initFlagsTables(conn);
		await initI18nTables(conn);
		await initToursTables(conn);
	}

	// ---- Flags & Events ----

	setFlag(conn: SqlExecutor, input: SetFlagInput): Promise<FlagDefinition> {
		return setFlag(conn, input, this.invalidationBus);
	}

	setBranchFlagOverride(
		conn: SqlExecutor,
		input: SetBranchOverrideInput,
	): Promise<FlagOverride> {
		return setBranchFlagOverride(conn, input, this.invalidationBus);
	}

	listFlags(conn: SqlExecutor, tenantId: string, branch?: string): Promise<FlagWithOverride[]> {
		return listFlags(conn, tenantId, branch);
	}

	deleteFlag(
		conn: SqlExecutor,
		tenantId: string,
		key: string,
		branch?: string,
	): Promise<boolean> {
		return deleteFlag(conn, tenantId, key, branch, this.invalidationBus);
	}

	evaluateFlag(
		conn: SqlExecutor,
		input: {
			tenantId: string;
			branch: string;
			key: string;
			context?: Record<string, unknown>;
		},
	): Promise<OfrepEvaluation | null> {
		return evaluateFlag(conn, input);
	}

	evaluateAllFlags(
		conn: SqlExecutor,
		input: {
			tenantId: string;
			branch: string;
			context?: Record<string, unknown>;
		},
	): Promise<{ flags: OfrepEvaluation[]; etag: string }> {
		return evaluateAllFlags(conn, input);
	}

	computeFlagsEtag(conn: SqlExecutor, tenantId: string, branch: string): Promise<string> {
		return computeFlagsEtag(conn, tenantId, branch);
	}

	rollbackFlag(
		conn: SqlExecutor,
		key: string,
		branch: string,
		tenantId: string,
		reason?: string,
	): Promise<RollbackFlagResult> {
		return rollbackFlag(conn, key, branch, tenantId, reason, this.invalidationBus);
	}

	resolveCohortBranch(
		conn: SqlExecutor,
		req: Request,
		context?: Record<string, unknown>,
		tenantId = "default",
	): Promise<string | null> {
		return resolveCohortBranch(conn, req, context, tenantId);
	}

	trackEvent(conn: SqlExecutor, input: TrackEventInput): Promise<ProductEventRecord> {
		return trackEvent(conn, input);
	}

	listEvents(conn: SqlExecutor, filter: ListEventsFilter): Promise<ProductEventRecord[]> {
		return listEvents(conn, filter);
	}

	// ---- i18n ----

	setI18nBundle(conn: SqlExecutor, input: SetI18nBundleInput): Promise<I18nBundleRecord> {
		return setI18nBundle(conn, input);
	}

	getI18nBundle(
		conn: SqlExecutor,
		input: {
			tenantId: string;
			branch: string;
			locale: string;
			namespace: string;
			defaultLocale?: string;
		},
	): Promise<ResolvedI18nBundle> {
		return getI18nBundle(conn, input);
	}

	listI18nNamespaces(
		conn: SqlExecutor,
		tenantId: string,
		branch: string,
	): Promise<Array<{ namespace: string; locales: string[] }>> {
		return listI18nNamespaces(conn, tenantId, branch);
	}

	recordMissingI18nKey(
		conn: SqlExecutor,
		input: {
			tenantId: string;
			branch: string;
			locale: string;
			namespace: string;
			key: string;
		},
	): Promise<MissingI18nKeyRecord> {
		return recordMissingI18nKey(conn, input);
	}

	listMissingI18nKeys(
		conn: SqlExecutor,
		tenantId: string,
		branch: string,
		locale?: string,
		namespace?: string,
	): Promise<MissingI18nKeyRecord[]> {
		return listMissingI18nKeys(conn, tenantId, branch, locale, namespace);
	}

	resolveText(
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
		return resolveText(conn, input);
	}

	// ---- Tours ----

	upsertTour(conn: SqlExecutor, input: UpsertTourInput): Promise<TourDefinition> {
		return upsertTour(conn, input);
	}

	listTours(conn: SqlExecutor, tenantId: string, branch: string): Promise<TourDefinition[]> {
		return listTours(conn, tenantId, branch);
	}

	deleteTour(
		conn: SqlExecutor,
		tenantId: string,
		branch: string,
		id: string,
	): Promise<boolean> {
		return deleteTour(conn, tenantId, branch, id);
	}

	getActiveTours(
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
		return getActiveTours(conn, input);
	}

	recordTourProgress(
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
		return recordTourProgress(conn, input);
	}
}
