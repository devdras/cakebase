import { existsSync } from "node:fs";
import { dirname, extname, join, normalize, resolve } from "node:path";

const DOCS_ROOT = dirname(resolve(import.meta.path));
const DIST_DIR = join(DOCS_ROOT, "dist");
const DEFAULT_PORT = Number.parseInt(process.env.PORT ?? "4173", 10);

const MIME_TYPES: Record<string, string> = {
	".html": "text/html; charset=utf-8",
	".js": "application/javascript; charset=utf-8",
	".css": "text/css; charset=utf-8",
	".json": "application/json; charset=utf-8",
	".svg": "image/svg+xml",
	".png": "image/png",
	".webp": "image/webp",
	".ico": "image/x-icon",
};

function resolveStaticPath(pathname: string): string | null {
	const decoded = decodeURIComponent(pathname);
	const relative = decoded.replace(/^\/+/, "");
	if (!relative) {
		return join(DIST_DIR, "index.html");
	}
	const safeRel = normalize(relative).replace(/^(\.\.(\/|\\|$))+/, "");
	const candidate = join(DIST_DIR, safeRel);
	if (candidate.startsWith(DIST_DIR) && existsSync(candidate) && !candidate.endsWith("/")) {
		return candidate;
	}
	if (safeRel.startsWith("docs/")) {
		const stripped = safeRel.slice(5);
		const prefixedCandidate = join(DIST_DIR, stripped);
		if (
			prefixedCandidate.startsWith(DIST_DIR) &&
			existsSync(prefixedCandidate) &&
			!prefixedCandidate.endsWith("/")
		) {
			return prefixedCandidate;
		}
	}
	return null;
}

export function startDocsServer(port = DEFAULT_PORT): ReturnType<typeof Bun.serve> {
	return Bun.serve({
		port,
		hostname: "127.0.0.1",
		fetch(req) {
			const url = new URL(req.url);
			if (url.pathname === "/healthz") {
				return new Response(JSON.stringify({ ok: true, service: "cakebase-docs" }), {
					headers: { "content-type": "application/json; charset=utf-8" },
				});
			}

			const staticFile = resolveStaticPath(url.pathname);
			if (staticFile) {
				const ext = extname(staticFile);
				const contentType = MIME_TYPES[ext] ?? "application/octet-stream";
				return new Response(Bun.file(staticFile), {
					headers: {
						"content-type": contentType,
						"cache-control": ext === ".html" ? "no-cache" : "public, max-age=3600",
					},
				});
			}

			// SPA fallback for /docs/<slug> and any client route
			const indexFile = join(DIST_DIR, "index.html");
			if (existsSync(indexFile)) {
				return new Response(Bun.file(indexFile), {
					headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache" },
				});
			}

			return new Response("Docs dist not built. Run: bun run apps/docs/build.ts", {
				status: 500,
				headers: { "content-type": "text/plain; charset=utf-8" },
			});
		},
	});
}

if (import.meta.main) {
	const server = startDocsServer();
	process.stdout.write(`Cakebase docs listening on http://127.0.0.1:${server.port}\n`);
}
