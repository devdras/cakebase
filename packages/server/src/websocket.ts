import type { RequestContext } from "@cakebase/db";
import type { ServerWebSocket } from "bun";

export interface CakebaseWebSocketData {
	routePattern: string;
	params: Record<string, string>;
	requestContext: RequestContext;
	url: URL;
	state: Record<string, unknown>;
}

export interface WebSocketUpgradeContext {
	req: Request;
	url: URL;
	params: Record<string, string>;
	requestContext: RequestContext;
}

export interface WebSocketRouteHandlers {
	upgrade?(
		ctx: WebSocketUpgradeContext,
	): Promise<Record<string, unknown> | Response | void> | Record<string, unknown> | Response | void;
	open?(ws: ServerWebSocket<CakebaseWebSocketData>): void | Promise<void>;
	message?(
		ws: ServerWebSocket<CakebaseWebSocketData>,
		message: string | Buffer,
	): void | Promise<void>;
	close?(
		ws: ServerWebSocket<CakebaseWebSocketData>,
		code: number,
		reason: string,
	): void | Promise<void>;
	drain?(ws: ServerWebSocket<CakebaseWebSocketData>): void;
}

export interface WebSocketRouteDefinition {
	pattern: string;
	segments: string[];
	handlers: WebSocketRouteHandlers;
}

export interface WebSocketRouteMatch {
	route: WebSocketRouteDefinition;
	params: Record<string, string>;
}

function splitPath(pathname: string): string[] {
	if (pathname === "/" || pathname === "") return [];
	const trimmed = pathname.startsWith("/") ? pathname.slice(1) : pathname;
	const withoutTrailing = trimmed.endsWith("/") ? trimmed.slice(0, -1) : trimmed;
	if (!withoutTrailing) return [];
	return withoutTrailing.split("/");
}

/**
 * Generates a branch- and tenant-isolated pub/sub topic name so WebSocket
 * broadcasts and realtime subscriptions never cross branch or tenant boundaries.
 */
export function branchTopic(ctx: { branch: string; tenantId: string }, topic: string): string {
	return `cb:${ctx.branch}:${ctx.tenantId}:${topic}`;
}

export class WebSocketRouter {
	private readonly routeList: WebSocketRouteDefinition[] = [];

	get routes(): readonly WebSocketRouteDefinition[] {
		return this.routeList;
	}

	add(pattern: string, handlers: WebSocketRouteHandlers): this {
		const normalized = pattern.startsWith("/") ? pattern : `/${pattern}`;
		this.routeList.push({
			pattern: normalized,
			segments: splitPath(normalized),
			handlers,
		});
		return this;
	}

	getByPattern(pattern: string): WebSocketRouteDefinition | undefined {
		return this.routeList.find((r) => r.pattern === pattern);
	}

	match(pathname: string): WebSocketRouteMatch | null {
		const pathSegments = splitPath(pathname);
		let bestMatch: WebSocketRouteMatch | null = null;
		let bestScore = -1;

		for (const route of this.routeList) {
			const params: Record<string, string> = {};
			const routeSegments = route.segments;
			let matched = true;
			let score = 0;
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
				if (!hasWildcard) score += 5;
				if (score > bestScore) {
					bestScore = score;
					bestMatch = { route, params };
				}
			}
		}

		return bestMatch;
	}
}
