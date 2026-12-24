import { existsSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { isRpcDefinition, isWorkflowDefinition } from "./define.ts";
import type { RpcRegistry } from "./registry.ts";

export interface LoadFunctionsResult {
	loadedRpcs: string[];
	loadedWorkflows: string[];
	filesScanned: number;
}

function collectModuleFiles(dir: string): string[] {
	const entries = readdirSync(dir);
	const files: string[] = [];

	for (const entry of entries) {
		const fullPath = join(dir, entry);
		const st = statSync(fullPath);
		if (st.isDirectory()) {
			files.push(...collectModuleFiles(fullPath));
		} else if (
			(entry.endsWith(".ts") ||
				entry.endsWith(".js") ||
				entry.endsWith(".mts") ||
				entry.endsWith(".mjs")) &&
			!entry.endsWith(".d.ts") &&
			!entry.endsWith(".test.ts") &&
			!entry.endsWith(".spec.ts")
		) {
			files.push(fullPath);
		}
	}

	return files.sort();
}

/**
 * Dynamically scans a directory of `*.ts`/`*.js` files (Appliance Mode) and registers
 * any exported RPC (`defineRpc`) or Workflow (`defineWorkflow`) definitions.
 */
export async function loadFunctionsFromDir(
	dir: string,
	registry: RpcRegistry,
): Promise<LoadFunctionsResult> {
	const absDir = resolve(dir);
	if (!existsSync(absDir)) {
		return { loadedRpcs: [], loadedWorkflows: [], filesScanned: 0 };
	}

	const files = collectModuleFiles(absDir);
	const loadedRpcs: string[] = [];
	const loadedWorkflows: string[] = [];

	for (const file of files) {
		const mod = (await import(pathToFileURL(file).href)) as Record<string, unknown>;
		for (const exported of Object.values(mod)) {
			if (isRpcDefinition(exported)) {
				registry.registerRpc(exported);
				loadedRpcs.push(exported.name);
			} else if (isWorkflowDefinition(exported)) {
				registry.registerWorkflow(exported);
				loadedWorkflows.push(exported.name);
			}
		}
	}

	return {
		loadedRpcs,
		loadedWorkflows,
		filesScanned: files.length,
	};
}
