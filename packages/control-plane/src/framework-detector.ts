import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export type DetectedFramework =
	| "nitro"
	| "nextjs-standalone"
	| "sveltekit"
	| "vite-spa";

export interface FrameworkDetectionResult {
	framework: DetectedFramework;
	buildCommand: string;
	outputDir: string;
	staticDir: string;
	startCommand?: string;
	confidence: "high" | "medium";
	signals: string[];
}

interface PackageJsonShape {
	dependencies?: Record<string, string>;
	devDependencies?: Record<string, string>;
	scripts?: Record<string, string>;
}

const NITRO_CONFIGS = [
	"nitro.config.ts",
	"nitro.config.js",
	"nitro.config.mjs",
	"nitro.config.cjs",
];

const NEXT_CONFIGS = [
	"next.config.ts",
	"next.config.js",
	"next.config.mjs",
	"next.config.cjs",
];

const SVELTE_CONFIGS = [
	"svelte.config.js",
	"svelte.config.ts",
	"svelte.config.mjs",
	"svelte.config.cjs",
];

const VITE_CONFIGS = [
	"vite.config.ts",
	"vite.config.js",
	"vite.config.mjs",
	"vite.config.cjs",
];

function findExistingFile(dir: string, candidates: string[]): string | null {
	for (const file of candidates) {
		if (existsSync(join(dir, file))) {
			return file;
		}
	}
	return null;
}

function readPackageJson(dir: string): PackageJsonShape {
	const pkgPath = join(dir, "package.json");
	if (!existsSync(pkgPath)) {
		return {};
	}
	try {
		return JSON.parse(readFileSync(pkgPath, "utf8")) as PackageJsonShape;
	} catch {
		return {};
	}
}

function hasDep(pkg: PackageJsonShape, name: string): boolean {
	return Boolean(pkg.dependencies?.[name] || pkg.devDependencies?.[name]);
}

function hasNextStandaloneOutput(configPath: string): boolean {
	try {
		const content = readFileSync(configPath, "utf8");
		return /output\s*:\s*["'`]standalone["'`]/.test(content);
	} catch {
		return false;
	}
}

export function detectFramework(projectDir: string): FrameworkDetectionResult {
	const pkg = readPackageJson(projectDir);
	const buildScript = pkg.scripts?.build;

	// 1. Nitro
	const nitroConfig = findExistingFile(projectDir, NITRO_CONFIGS);
	const hasNitropack = hasDep(pkg, "nitropack");
	if (nitroConfig || hasNitropack) {
		const signals: string[] = [];
		if (nitroConfig) signals.push(`config:${nitroConfig}`);
		if (hasNitropack) signals.push("dep:nitropack");
		return {
			framework: "nitro",
			buildCommand: buildScript ? "bun run build" : "bunx nitro build",
			outputDir: ".output",
			staticDir: ".output/public",
			startCommand: "bun .output/server/index.mjs",
			confidence: nitroConfig ? "high" : "medium",
			signals,
		};
	}

	// 2. Next.js standalone
	const nextConfig = findExistingFile(projectDir, NEXT_CONFIGS);
	const hasNextDep = hasDep(pkg, "next");
	if (nextConfig || hasNextDep) {
		const signals: string[] = [];
		let isStandalone = false;
		if (nextConfig) {
			signals.push(`config:${nextConfig}`);
			if (hasNextStandaloneOutput(join(projectDir, nextConfig))) {
				signals.push("next.output:standalone");
				isStandalone = true;
			}
		}
		if (hasNextDep) signals.push("dep:next");
		return {
			framework: "nextjs-standalone",
			buildCommand: buildScript ? "bun run build" : "bunx next build",
			outputDir: ".next/standalone",
			staticDir: ".next/static",
			startCommand: "bun .next/standalone/server.js",
			confidence: isStandalone || (nextConfig && hasNextDep) ? "high" : "medium",
			signals,
		};
	}

	// 3. SvelteKit
	const svelteConfig = findExistingFile(projectDir, SVELTE_CONFIGS);
	const hasSvelteKitDep = hasDep(pkg, "@sveltejs/kit");
	if (svelteConfig || hasSvelteKitDep) {
		const signals: string[] = [];
		if (svelteConfig) signals.push(`config:${svelteConfig}`);
		if (hasSvelteKitDep) signals.push("dep:@sveltejs/kit");
		return {
			framework: "sveltekit",
			buildCommand: buildScript ? "bun run build" : "bunx vite build",
			outputDir: "build",
			staticDir: "build/client",
			startCommand: "bun build/index.js",
			confidence: svelteConfig ? "high" : "medium",
			signals,
		};
	}

	// 4. Vite SPA
	const viteConfig = findExistingFile(projectDir, VITE_CONFIGS);
	const hasViteDep = hasDep(pkg, "vite");
	if (viteConfig || hasViteDep) {
		const signals: string[] = [];
		if (viteConfig) signals.push(`config:${viteConfig}`);
		if (hasViteDep) signals.push("dep:vite");
		return {
			framework: "vite-spa",
			buildCommand: buildScript ? "bun run build" : "bunx vite build",
			outputDir: "dist",
			staticDir: "dist",
			confidence: viteConfig ? "high" : "medium",
			signals,
		};
	}

	throw new Error(
		`Could not detect a supported framework in "${projectDir}". Expected Nitro, Next.js standalone, SvelteKit, or Vite SPA.`,
	);
}
