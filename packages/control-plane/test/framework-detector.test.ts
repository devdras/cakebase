import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { detectFramework } from "../src/framework-detector.ts";

const tempDirs: string[] = [];

function makeTempProject(): string {
	const dir = mkdtempSync(join(tmpdir(), "cb-fw-detect-"));
	tempDirs.push(dir);
	return dir;
}

afterEach(() => {
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop()!;
		rmSync(dir, { recursive: true, force: true });
	}
});

describe("detectFramework", () => {
	test("detects Nitro by config file and nitropack dep", () => {
		const dir = makeTempProject();
		writeFileSync(join(dir, "nitro.config.ts"), "export default {};\n");
		writeFileSync(
			join(dir, "package.json"),
			JSON.stringify({
				dependencies: { nitropack: "^2.10.0" },
				scripts: { build: "nitro build" },
			}),
		);

		const result = detectFramework(dir);
		expect(result.framework).toBe("nitro");
		expect(result.buildCommand).toBe("bun run build");
		expect(result.outputDir).toBe(".output");
		expect(result.staticDir).toBe(".output/public");
		expect(result.startCommand).toBe("bun .output/server/index.mjs");
		expect(result.confidence).toBe("high");
		expect(result.signals).toContain("config:nitro.config.ts");
		expect(result.signals).toContain("dep:nitropack");
	});

	test("detects Next.js standalone with output: standalone", () => {
		const dir = makeTempProject();
		writeFileSync(
			join(dir, "next.config.mjs"),
			'export default { output: "standalone" };\n',
		);
		writeFileSync(
			join(dir, "package.json"),
			JSON.stringify({
				dependencies: { next: "16.0.0" },
			}),
		);

		const result = detectFramework(dir);
		expect(result.framework).toBe("nextjs-standalone");
		expect(result.buildCommand).toBe("bunx next build");
		expect(result.outputDir).toBe(".next/standalone");
		expect(result.staticDir).toBe(".next/static");
		expect(result.startCommand).toBe("bun .next/standalone/server.js");
		expect(result.confidence).toBe("high");
		expect(result.signals).toContain("next.output:standalone");
	});

	test("detects SvelteKit by config and @sveltejs/kit dep", () => {
		const dir = makeTempProject();
		writeFileSync(join(dir, "svelte.config.js"), "export default {};\n");
		writeFileSync(
			join(dir, "package.json"),
			JSON.stringify({
				devDependencies: { "@sveltejs/kit": "^2.0.0" },
				scripts: { build: "vite build" },
			}),
		);

		const result = detectFramework(dir);
		expect(result.framework).toBe("sveltekit");
		expect(result.buildCommand).toBe("bun run build");
		expect(result.outputDir).toBe("build");
		expect(result.staticDir).toBe("build/client");
		expect(result.startCommand).toBe("bun build/index.js");
		expect(result.confidence).toBe("high");
	});

	test("detects Vite SPA by vite.config.ts", () => {
		const dir = makeTempProject();
		writeFileSync(join(dir, "vite.config.ts"), "export default {};\n");
		writeFileSync(
			join(dir, "package.json"),
			JSON.stringify({
				devDependencies: { vite: "^6.0.0" },
			}),
		);

		const result = detectFramework(dir);
		expect(result.framework).toBe("vite-spa");
		expect(result.outputDir).toBe("dist");
		expect(result.staticDir).toBe("dist");
		expect(result.startCommand).toBeUndefined();
		expect(result.confidence).toBe("high");
	});

	test("throws when no supported framework is detected", () => {
		const dir = makeTempProject();
		expect(() => detectFramework(dir)).toThrow(
			/Could not detect a supported framework/,
		);
	});
});
