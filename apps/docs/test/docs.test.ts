import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { buildDocs } from "../build.ts";
import { searchDocs } from "../src/search.ts";

const DOCS_ROOT = resolve(dirname(import.meta.path), "..");
const REPO_ROOT = resolve(DOCS_ROOT, "../..");
const CONTENT_DIR = join(DOCS_ROOT, "content");
const DIST_DIR = join(DOCS_ROOT, "dist");

describe("apps/docs build & content verification", async () => {
	const pages = await buildDocs();

	test("produces dist/index.html, app.js, and styles.css with zero external CDNs", () => {
		for (const file of ["index.html", "app.js", "styles.css"]) {
			const full = join(DIST_DIR, file);
			expect(existsSync(full)).toBe(true);
			expect(statSync(full).size).toBeGreaterThan(0);
		}

		const html = readFileSync(join(DIST_DIR, "index.html"), "utf8");
		expect(html).not.toMatch(/fonts\.googleapis\.com/i);
		expect(html).not.toMatch(/cdn\.jsdelivr\.net/i);
		expect(html).not.toMatch(/unpkg\.com/i);
	});

	test("renders all 12 Markdown guides to non-empty HTML with heading anchors", () => {
		expect(pages.length).toBe(12);
		for (const page of pages) {
			expect(page.slug.length).toBeGreaterThan(0);
			expect(page.title.length).toBeGreaterThan(0);
			expect(page.section.length).toBeGreaterThan(0);
			expect(page.html.length).toBeGreaterThan(100);
			expect(page.plainText.length).toBeGreaterThan(100);
			expect(page.headings.length).toBeGreaterThan(0);
		}
	});

	test("full-text search finds expected top pages for key queries", () => {
		const expectations: Array<[string, string]> = [
			["$5 VPS", "deploy-5-dollar-vps"],
			["PocketBase", "from-pocketbase"],
			["Supabase", "from-supabase"],
			["WebSocket", "realtime-and-games"],
			["gotchas", "gotchas"],
			["423", "gotchas"],
			["bun lint", "reference"],
			["create-next-app", "quickstart"],
		];

		for (const [query, expectedSlug] of expectations) {
			const results = searchDocs(pages, query);
			expect(results.length).toBeGreaterThan(0);
			expect(results[0].page.slug).toBe(expectedSlug);
		}
	});

	test("every examples/<name> path referenced in content/*.md exists on disk", () => {
		const files = readdirSync(CONTENT_DIR).filter((f) => f.endsWith(".md"));
		const refs = new Set<string>();
		for (const file of files) {
			const text = readFileSync(join(CONTENT_DIR, file), "utf8");
			const matches = text.matchAll(/examples\/([a-z0-9-]+)/gi);
			for (const m of matches) {
				if (m[1]) refs.add(m[1]);
			}
		}

		expect(refs.size).toBe(8);
		for (const name of refs) {
			const examplePath = join(REPO_ROOT, "examples", name);
			expect(existsSync(examplePath)).toBe(true);
		}
	});

	test("every internal /docs/<slug> link resolves to a real doc slug", () => {
		const validSlugs = new Set(pages.map((p) => p.slug));
		const files = readdirSync(CONTENT_DIR).filter((f) => f.endsWith(".md"));
		let linkCount = 0;

		for (const file of files) {
			const text = readFileSync(join(CONTENT_DIR, file), "utf8");
			const matches = text.matchAll(/\]\(\/docs\/([a-z0-9-]+)(?:#[^)]+)?\)/gi);
			for (const m of matches) {
				linkCount++;
				expect(validSlugs.has(m[1])).toBe(true);
			}
		}

		expect(linkCount).toBeGreaterThan(0);
	});

	test("every /docs/assets/<file> image referenced in content/*.md exists in dist/assets/", () => {
		const files = readdirSync(CONTENT_DIR).filter((f) => f.endsWith(".md"));
		const images = new Set<string>();

		for (const file of files) {
			const text = readFileSync(join(CONTENT_DIR, file), "utf8");
			const matches = text.matchAll(/\/docs\/assets\/([a-z0-9._-]+)/gi);
			for (const m of matches) {
				if (m[1]) images.add(m[1]);
			}
		}

		expect(images.size).toBeGreaterThanOrEqual(2);
		for (const name of images) {
			const fullPath = join(DIST_DIR, "assets", name);
			expect(existsSync(fullPath)).toBe(true);
			expect(statSync(fullPath).size).toBeGreaterThan(0);
		}
	});
});
