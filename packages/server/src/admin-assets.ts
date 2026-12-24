export interface AdminAssetEntry {
	contentType: string;
	base64: string;
	etag: string;
}

const PLACEHOLDER_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Cakebase Admin</title>
  <style>
    body {
      margin: 0;
      font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      background: #0f172a;
      color: #f8fafc;
      display: grid;
      place-items: center;
      min-height: 100vh;
    }
    main {
      max-width: 36rem;
      padding: 2rem;
      border: 1px solid #334155;
      border-radius: 0.75rem;
      background: #1e293b;
    }
    h1 { margin: 0 0 0.5rem; font-size: 1.5rem; }
    p { margin: 0; color: #cbd5e1; line-height: 1.5; }
    code { color: #38bdf8; }
  </style>
</head>
<body>
  <main>
    <h1>Cakebase Admin Console</h1>
    <p>Admin UI bundle placeholder. Run <code>bun run build:ui</code> to embed the full console.</p>
  </main>
</body>
</html>
`;

const encoder = new TextEncoder();
const placeholderBytes = encoder.encode(PLACEHOLDER_HTML);
const placeholderBase64 = Buffer.from(placeholderBytes).toString("base64");
const placeholderHash = new Bun.CryptoHasher("sha256").update(placeholderBytes).digest("hex").slice(0, 16);

export const ADMIN_ASSETS: Record<string, AdminAssetEntry> = {
	"index.html": {
		contentType: "text/html; charset=utf-8",
		base64: placeholderBase64,
		etag: `"${placeholderHash}"`,
	},
};

function etagMatches(headerValue: string | null, etag: string): boolean {
	if (!headerValue) return false;
	const normalize = (value: string) => value.trim().replace(/^W\//, "");
	const target = normalize(etag);
	return headerValue.split(",").some((part) => {
		const trimmed = normalize(part);
		return trimmed === "*" || trimmed === target;
	});
}

function decodeBase64(base64: string): Uint8Array<ArrayBuffer> {
	const buf = Buffer.from(base64, "base64");
	const bytes = new Uint8Array(new ArrayBuffer(buf.byteLength));
	bytes.set(buf);
	return bytes;
}

export function serveAdminAsset(pathname: string, req: Request): Response | null {
	if (pathname !== "/_admin" && !pathname.startsWith("/_admin/")) {
		return null;
	}

	let key: string;
	if (pathname === "/_admin" || pathname === "/_admin/") {
		key = "index.html";
	} else {
		const rawKey = pathname.slice("/_admin/".length);
		let decodedKey = rawKey;
		try {
			decodedKey = decodeURIComponent(rawKey);
		} catch {
			return new Response("Bad Request", { status: 400 });
		}
		key = decodedKey.replace(/^\/+/, "") || "index.html";
	}

	const asset = ADMIN_ASSETS[key] ?? ADMIN_ASSETS["index.html"];
	if (!asset) {
		return new Response("Not Found", { status: 404 });
	}

	const isHtml = asset.contentType.startsWith("text/html");
	const cacheControl = isHtml ? "no-cache" : "public, max-age=31536000, immutable";
	const headers: Record<string, string> = {
		ETag: asset.etag,
		"Cache-Control": cacheControl,
	};

	if (etagMatches(req.headers.get("if-none-match"), asset.etag)) {
		return new Response(null, { status: 304, headers });
	}

	const body = decodeBase64(asset.base64);
	return new Response(body, {
		status: 200,
		headers: {
			...headers,
			"Content-Type": asset.contentType,
		},
	});
}
