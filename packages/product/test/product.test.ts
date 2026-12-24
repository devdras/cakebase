import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type DbConnection, createDbConnection } from "@cakebase/db";
import {
	type FlagInvalidationEvent,
	ProductService,
	buildLocaleFallbackChain,
	evaluateSegment,
	matchesRules,
	stableBucket,
} from "../src/index.ts";

describe("targeting", () => {
	it("computes deterministic buckets in 0..99", () => {
		const a = stableBucket("new-checkout", "user-123");
		const b = stableBucket("new-checkout", "user-123");
		const c = stableBucket("other-flag", "user-123");

		expect(a).toBe(b);
		expect(a).toBeGreaterThanOrEqual(0);
		expect(a).toBeLessThan(100);
		expect(c).toBeGreaterThanOrEqual(0);
		expect(c).toBeLessThan(100);
	});

	it("evaluates all operators including nested attributes", () => {
		const ctx = {
			plan: "enterprise",
			seats: 25,
			email: "alice@acme.io",
			tags: ["beta", "vip"],
			org: { region: "eu-west-1" },
		};

		expect(matchesRules([{ attribute: "plan", operator: "eq", value: "enterprise" }], ctx)).toBe(
			true,
		);
		expect(matchesRules([{ attribute: "plan", operator: "neq", value: "free" }], ctx)).toBe(true);
		expect(
			matchesRules([{ attribute: "plan", operator: "in", value: ["pro", "enterprise"] }], ctx),
		).toBe(true);
		expect(
			matchesRules([{ attribute: "plan", operator: "not_in", value: ["free", "trial"] }], ctx),
		).toBe(true);
		expect(
			matchesRules([{ attribute: "email", operator: "contains", value: "@acme.io" }], ctx),
		).toBe(true);
		expect(matchesRules([{ attribute: "tags", operator: "contains", value: "vip" }], ctx)).toBe(
			true,
		);
		expect(
			matchesRules([{ attribute: "email", operator: "starts_with", value: "alice@" }], ctx),
		).toBe(true);
		expect(matchesRules([{ attribute: "seats", operator: "gt", value: 10 }], ctx)).toBe(true);
		expect(matchesRules([{ attribute: "seats", operator: "lt", value: 50 }], ctx)).toBe(true);
		expect(
			matchesRules([{ attribute: "org.region", operator: "eq", value: "eu-west-1" }], ctx),
		).toBe(true);
		expect(matchesRules([{ attribute: "seats", operator: "gt", value: 100 }], ctx)).toBe(false);
	});

	it("respects rolloutPercent boundaries and deterministic bucketing", () => {
		const ctx = { targetingKey: "user-42", plan: "pro" };
		const bucket = stableBucket("exp-1", "user-42");

		expect(evaluateSegment({ rules: [], rolloutPercent: 0 }, "exp-1", ctx)).toBe(false);
		expect(evaluateSegment({ rules: [], rolloutPercent: 100 }, "exp-1", ctx)).toBe(true);
		expect(evaluateSegment({ rules: [], rolloutPercent: bucket + 1 }, "exp-1", ctx)).toBe(true);
		expect(evaluateSegment({ rules: [], rolloutPercent: bucket }, "exp-1", ctx)).toBe(false);
	});
});

describe("ProductService", () => {
	let tempDir: string;
	let conn: DbConnection;
	let service: ProductService;

	beforeEach(async () => {
		tempDir = mkdtempSync(join(tmpdir(), "cakebase-product-"));
		conn = await createDbConnection({
			dialect: "sqlite",
			dataDir: tempDir,
			branch: "main",
		});
		service = new ProductService();
		await service.init(conn);
	});

	afterEach(async () => {
		await conn.close();
		rmSync(tempDir, { recursive: true, force: true });
	});

	it("supports OFREP evaluation, ETag stability, and branch override isolation", async () => {
		await service.setFlag(conn, {
			tenantId: "t1",
			key: "dark_mode",
			defaultValue: false,
			segments: [
				{
					rules: [{ attribute: "plan", operator: "eq", value: "pro" }],
					variant: true,
				},
			],
		});
		await service.setFlag(conn, {
			tenantId: "t1",
			key: "banner_text",
			defaultValue: "Welcome",
		});
		await service.setFlag(conn, {
			tenantId: "t1",
			key: "rate_limit",
			defaultValue: 100,
		});
		await service.setFlag(conn, {
			tenantId: "t1",
			key: "ui_config",
			defaultValue: { theme: "light", compact: false },
		});

		const unknown = await service.evaluateFlag(conn, {
			tenantId: "t1",
			branch: "main",
			key: "does_not_exist",
		});
		expect(unknown).toBeNull();

		const freeEval = await service.evaluateFlag(conn, {
			tenantId: "t1",
			branch: "main",
			key: "dark_mode",
			context: { plan: "free" },
		});
		expect(freeEval).toMatchObject({ key: "dark_mode", value: false, reason: "STATIC" });

		const proEval = await service.evaluateFlag(conn, {
			tenantId: "t1",
			branch: "main",
			key: "dark_mode",
			context: { plan: "pro" },
		});
		expect(proEval).toMatchObject({ key: "dark_mode", value: true, reason: "TARGETING_MATCH" });

		const allMain1 = await service.evaluateAllFlags(conn, {
			tenantId: "t1",
			branch: "main",
			context: { plan: "free" },
		});
		expect(allMain1.flags).toHaveLength(4);
		expect(allMain1.etag.startsWith('"')).toBe(true);
		expect(allMain1.etag.endsWith('"')).toBe(true);

		const etagAgain = await service.computeFlagsEtag(conn, "t1", "main");
		expect(etagAgain).toBe(allMain1.etag);

		// Override dark_mode on preview branch without mutating main
		await service.setBranchFlagOverride(conn, {
			tenantId: "t1",
			branch: "preview",
			key: "dark_mode",
			value: true,
			variant: "preview-on",
		});

		const previewEval = await service.evaluateFlag(conn, {
			tenantId: "t1",
			branch: "preview",
			key: "dark_mode",
			context: { plan: "free" },
		});
		expect(previewEval).toMatchObject({
			key: "dark_mode",
			value: true,
			variant: "preview-on",
			reason: "BRANCH_OVERRIDE",
		});

		const mainStillFalse = await service.evaluateFlag(conn, {
			tenantId: "t1",
			branch: "main",
			key: "dark_mode",
			context: { plan: "free" },
		});
		expect(mainStillFalse?.value).toBe(false);

		const previewEtag = await service.computeFlagsEtag(conn, "t1", "preview");
		expect(previewEtag).not.toBe(allMain1.etag);
	});

	it("rolls back a flag to false, increments version, and broadcasts SSE invalidation", async () => {
		await service.setFlag(conn, {
			tenantId: "t1",
			key: "new_billing",
			defaultValue: true,
		});

		const received: FlagInvalidationEvent[] = [];
		const unsub = service.invalidationBus.subscribe((ev) => received.push(ev));

		const sseRes = service.invalidationBus.createSseResponse({ tenantId: "t1" });
		const reader = sseRes.body!.getReader();
		const decoder = new TextDecoder();

		// Read initial connected comment
		const firstChunk = await reader.read();
		expect(decoder.decode(firstChunk.value)).toContain(": connected");

		const rollback = await service.rollbackFlag(
			conn,
			"new_billing",
			"main",
			"t1",
			"error rate spike",
		);
		expect(rollback.value).toBe(false);
		expect(rollback.version).toBe(2);
		expect(rollback.reason).toBe("error rate spike");

		const sseChunk = await reader.read();
		const sseText = decoder.decode(sseChunk.value);
		expect(sseText).toContain("event: flag_rollback");
		expect(sseText).toContain('"key":"new_billing"');
		expect(sseText).toContain('"reason":"error rate spike"');

		await reader.cancel();
		unsub();

		expect(received).toHaveLength(1);
		expect(received[0].type).toBe("flag_rollback");

		const after = await service.evaluateFlag(conn, {
			tenantId: "t1",
			branch: "main",
			key: "new_billing",
		});
		expect(after?.value).toBe(false);
	});

	it("routes cohorts to preview/canary branches", async () => {
		await service.setFlag(conn, {
			tenantId: "t1",
			key: "canary_router",
			defaultValue: false,
			segments: [
				{
					rules: [{ attribute: "cohort", operator: "eq", value: "beta" }],
					branch: "canary-v2",
					variant: true,
				},
			],
		});

		const betaReq = new Request("http://localhost/v1/test", {
			headers: { "x-cakebase-cohort": "beta" },
		});
		const stableReq = new Request("http://localhost/v1/test", {
			headers: { "x-cakebase-cohort": "stable" },
		});

		expect(await service.resolveCohortBranch(conn, betaReq, {}, "t1")).toBe("canary-v2");
		expect(await service.resolveCohortBranch(conn, stableReq, {}, "t1")).toBeNull();
	});

	it("tracks and filters product events", async () => {
		await service.trackEvent(conn, {
			tenantId: "t1",
			branch: "main",
			eventName: "checkout_started",
			userId: "u1",
			properties: { amount: 49 },
		});
		await service.trackEvent(conn, {
			tenantId: "t1",
			branch: "main",
			eventName: "signup_completed",
			userId: "u2",
		});

		const all = await service.listEvents(conn, { tenantId: "t1" });
		expect(all).toHaveLength(2);

		const filtered = await service.listEvents(conn, {
			tenantId: "t1",
			eventName: "checkout_started",
		});
		expect(filtered).toHaveLength(1);
		expect(filtered[0].properties).toEqual({ amount: 49 });
	});

	it("resolves i18n fallback chains, ETags, and records missing keys", async () => {
		expect(buildLocaleFallbackChain("fr-CA")).toEqual(["fr-CA", "fr", "en"]);
		expect(buildLocaleFallbackChain("en-US")).toEqual(["en-US", "en"]);
		expect(buildLocaleFallbackChain("zh-Hant-TW")).toEqual(["zh-Hant-TW", "zh-Hant", "zh", "en"]);

		await service.setI18nBundle(conn, {
			tenantId: "t1",
			branch: "main",
			locale: "en",
			namespace: "common",
			entries: { hello: "Hello", bye: "Goodbye", only_en: "English only" },
		});
		await service.setI18nBundle(conn, {
			tenantId: "t1",
			branch: "main",
			locale: "fr",
			namespace: "common",
			entries: { hello: "Bonjour", bye: "Au revoir" },
		});
		await service.setI18nBundle(conn, {
			tenantId: "t1",
			branch: "main",
			locale: "fr-CA",
			namespace: "common",
			entries: { bye: "À tantôt" },
		});

		const bundle1 = await service.getI18nBundle(conn, {
			tenantId: "t1",
			branch: "main",
			locale: "fr-CA",
			namespace: "common",
		});
		expect(bundle1.fallbackChain).toEqual(["fr-CA", "fr", "en"]);
		expect(bundle1.entries).toEqual({
			hello: "Bonjour",
			bye: "À tantôt",
			only_en: "English only",
		});
		expect(bundle1.etag.startsWith('"')).toBe(true);

		const namespaces = await service.listI18nNamespaces(conn, "t1", "main");
		expect(namespaces).toEqual([{ namespace: "common", locales: ["en", "fr", "fr-CA"] }]);

		const m1 = await service.recordMissingI18nKey(conn, {
			tenantId: "t1",
			branch: "main",
			locale: "fr-CA",
			namespace: "common",
			key: "missing.cta",
		});
		expect(m1.seenCount).toBe(1);

		const m2 = await service.recordMissingI18nKey(conn, {
			tenantId: "t1",
			branch: "main",
			locale: "fr-CA",
			namespace: "common",
			key: "missing.cta",
		});
		expect(m2.seenCount).toBe(2);

		const missingList = await service.listMissingI18nKeys(conn, "t1", "main", "fr-CA");
		expect(missingList).toHaveLength(1);
		expect(missingList[0].seenCount).toBe(2);
	});

	it("evaluates tours with shared targeting, resolves i18n steps, and persists progress", async () => {
		await service.setI18nBundle(conn, {
			tenantId: "t1",
			branch: "main",
			locale: "en",
			namespace: "tours",
			entries: {
				welcome_title: "Welcome!",
				welcome_body: "Click here to start.",
			},
		});
		await service.setI18nBundle(conn, {
			tenantId: "t1",
			branch: "main",
			locale: "fr",
			namespace: "tours",
			entries: {
				welcome_title: "Bienvenue !",
			},
		});

		const tour = await service.upsertTour(conn, {
			tenantId: "t1",
			branch: "main",
			name: "Onboarding",
			targeting: {
				rules: [{ attribute: "plan", operator: "eq", value: "pro" }],
			},
			steps: [
				{
					selector: "#start",
					titleKey: "welcome_title",
					bodyKey: "welcome_body",
				},
				{
					selector: "#finish",
					title: "All done",
					body: "Enjoy Cakebase!",
				},
			],
		});

		const freeTours = await service.getActiveTours(conn, {
			tenantId: "t1",
			branch: "main",
			userId: "u1",
			locale: "fr",
			context: { plan: "free" },
		});
		expect(freeTours).toHaveLength(0);

		const proToursFr = await service.getActiveTours(conn, {
			tenantId: "t1",
			branch: "main",
			userId: "u1",
			locale: "fr",
			context: { plan: "pro" },
		});
		expect(proToursFr).toHaveLength(1);
		expect(proToursFr[0].steps[0].title).toBe("Bienvenue !");
		expect(proToursFr[0].steps[0].body).toBe("Click here to start.");
		expect(proToursFr[0].steps[1].title).toBe("All done");
		expect(proToursFr[0].progress).toEqual({ currentStep: 0, status: "active" });

		await service.recordTourProgress(conn, {
			tourId: tour.id,
			userId: "u1",
			tenantId: "t1",
			branch: "main",
			currentStep: 1,
			status: "active",
		});
		const inProgress = await service.getActiveTours(conn, {
			tenantId: "t1",
			branch: "main",
			userId: "u1",
			locale: "en",
			context: { plan: "pro" },
		});
		expect(inProgress[0].progress).toEqual({ currentStep: 1, status: "active" });

		await service.recordTourProgress(conn, {
			tourId: tour.id,
			userId: "u1",
			tenantId: "t1",
			branch: "main",
			currentStep: 2,
			status: "completed",
		});
		const afterCompleteU1 = await service.getActiveTours(conn, {
			tenantId: "t1",
			branch: "main",
			userId: "u1",
			locale: "en",
			context: { plan: "pro" },
		});
		expect(afterCompleteU1).toHaveLength(0);

		// Another user still sees the tour
		const u2Tours = await service.getActiveTours(conn, {
			tenantId: "t1",
			branch: "main",
			userId: "u2",
			locale: "en",
			context: { plan: "pro" },
		});
		expect(u2Tours).toHaveLength(1);
	});
});
