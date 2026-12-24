import type { RequestContext } from "@cakebase/db";

export type ServerRole = "all" | "api" | "worker" | "admin";

export interface RouteContext {
	req: Request;
	url: URL;
	params: Record<string, string>;
	requestContext: RequestContext;
	state: Record<string, unknown>;
}

export type RouteHandler = (ctx: RouteContext) => Promise<Response> | Response;

export type Middleware = (ctx: RouteContext, next: () => Promise<Response>) => Promise<Response>;

export interface RouteOptions {
	roles?: ServerRole[];
	tag?: string;
}

export interface RouteDefinition {
	method: string;
	pattern: string;
	segments: string[];
	handler: RouteHandler;
	roles?: ServerRole[];
	tag?: string;
}

export interface RouteMatch {
	route: RouteDefinition;
	params: Record<string, string>;
}

function splitPath(pathname: string): string[] {
	if (pathname === "/" || pathname === "") return [];
	const trimmed = pathname.startsWith("/") ? pathname.slice(1) : pathname;
	const withoutTrailing = trimmed.endsWith("/") ? trimmed.slice(0, -1) : trimmed;
	if (!withoutTrailing) return [];
	return withoutTrailing.split("/");
}

export function isRoleAllowed(route: RouteDefinition, role: ServerRole): boolean {
	if (!route.roles || route.roles.length === 0) return true;
	if (role === "all") return true;
	return route.roles.includes(role);
}

export function composeMiddlewares(middlewares: Middleware[], handler: RouteHandler): RouteHandler {
	return async (ctx: RouteContext): Promise<Response> => {
		let index = -1;

		const dispatch = async (i: number): Promise<Response> => {
			if (i <= index) {
				throw new Error("next() called multiple times");
			}
			index = i;

			if (i === middlewares.length) {
				return handler(ctx);
			}

			const mw = middlewares[i];
			return mw(ctx, () => dispatch(i + 1));
		};

		return dispatch(0);
	};
}

export class Router {
	private readonly routeList: RouteDefinition[] = [];

	get routes(): readonly RouteDefinition[] {
		return this.routeList;
	}

	add(method: string, pattern: string, handler: RouteHandler, opts?: RouteOptions): this {
		const normalizedMethod = method.toUpperCase();
		const normalizedPattern = pattern.startsWith("/") ? pattern : `/${pattern}`;
		this.routeList.push({
			method: normalizedMethod,
			pattern: normalizedPattern,
			segments: splitPath(normalizedPattern),
			handler,
			roles: opts?.roles,
			tag: opts?.tag,
		});
		return this;
	}

	match(method: string, pathname: string): RouteMatch | null {
		const normalizedMethod = method.toUpperCase();
		const pathSegments = splitPath(pathname);

		let bestMatch: RouteMatch | null = null;
		let bestScore = -1;

		for (const route of this.routeList) {
			if (route.method !== normalizedMethod && route.method !== "*" && route.method !== "ALL") {
				continue;
			}

			const params: Record<string, string> = {};
			const routeSegments = route.segments;
			let matched = true;
			let score = route.method === normalizedMethod ? 10 : 0;
			let hasWildcard = false;
			let i = 0;

			for (; i < routeSegments.length; i++) {
				const routeSeg = routeSegments[i];

				if (routeSeg.startsWith("*")) {
					const paramName = routeSeg.slice(1) || "wildcard";
					const rest = pathSegments.slice(i).join("/");
					try {
						params[paramName] = decodeURIComponent(rest);
					} catch {
						params[paramName] = rest;
					}
					hasWildcard = true;
					score += 1;
					i = pathSegments.length;
					break;
				}

				if (i >= pathSegments.length) {
					matched = false;
					break;
				}

				const pathSeg = pathSegments[i];
				if (routeSeg.startsWith(":")) {
					const paramName = routeSeg.slice(1);
					try {
						params[paramName] = decodeURIComponent(pathSeg);
					} catch {
						params[paramName] = pathSeg;
					}
					score += 20;
				} else if (routeSeg === pathSeg) {
					score += 30;
				} else {
					matched = false;
					break;
				}
			}

			if (matched && i === pathSegments.length) {
				if (!hasWildcard) {
					score += 5;
				}
				if (score > bestScore) {
					bestScore = score;
					bestMatch = { route, params };
				}
			}
		}

		return bestMatch;
	}
}
