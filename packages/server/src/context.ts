import { AsyncLocalStorage } from "node:async_hooks";
import type { RequestContext } from "@cakebase/db";

const contextStorage = new AsyncLocalStorage<RequestContext>();

const IGNORED_SUBDOMAINS = new Set(["www", "api", "admin", "localhost", "127"]);

export interface ResolveRequestContextOptions {
	defaultTenantId?: string;
	defaultBranch?: string;
	resolveCohortBranch?: (req: Request) => Promise<string | undefined> | string | undefined;
}

export function runWithContext<T>(ctx: RequestContext, fn: () => T): T {
	return contextStorage.run(ctx, fn);
}

export function getCurrentContext(): RequestContext | undefined {
	return contextStorage.getStore();
}

function extractSubdomainBranch(req: Request): string | undefined {
	const rawHost = req.headers.get("host");
	let hostname = rawHost ? rawHost.split(":")[0].trim().toLowerCase() : "";

	if (!hostname) {
		try {
			hostname = new URL(req.url).hostname.toLowerCase();
		} catch {
			return undefined;
		}
	}

	let candidate: string | undefined;
	if (hostname.endsWith(".localhost")) {
		candidate = hostname.slice(0, -".localhost".length);
	} else if (hostname.endsWith(".cakebase.local")) {
		candidate = hostname.slice(0, -".cakebase.local".length);
	} else {
		return undefined;
	}

	if (!candidate) return undefined;
	// If nested subdomains exist, use the leftmost label
	const label = candidate.split(".")[0]?.trim();
	if (!label || IGNORED_SUBDOMAINS.has(label)) {
		return undefined;
	}

	return label;
}

export async function resolveRequestContext(
	req: Request,
	opts?: ResolveRequestContextOptions,
): Promise<RequestContext> {
	const tenantId =
		req.headers.get("x-cakebase-tenant")?.trim() || opts?.defaultTenantId || "default";

	const headerBranch = req.headers.get("x-cakebase-branch")?.trim();
	const subdomainBranch = headerBranch ? undefined : extractSubdomainBranch(req);
	let branch = headerBranch || subdomainBranch;

	if (!branch && opts?.resolveCohortBranch) {
		const cohortBranch = (await opts.resolveCohortBranch(req))?.trim();
		if (cohortBranch) {
			branch = cohortBranch;
		}
	}

	const requestId = req.headers.get("x-request-id")?.trim() || crypto.randomUUID();
	const actorId = req.headers.get("x-cakebase-actor")?.trim() || undefined;

	return {
		tenantId,
		branch: branch || opts?.defaultBranch || "main",
		requestId,
		...(actorId ? { actorId } : {}),
	};
}
