import type { SqlExecutor } from "@cakebase/db";

export interface PromptRecord {
	name: string;
	branch: string;
	version: number;
	template: string;
	variables: string[];
	modelHint: string | null;
	createdAt: string;
}

export interface SavePromptInput {
	name: string;
	branch?: string;
	template: string;
	variables?: string[];
	modelHint?: string | null;
	version?: number;
}

export interface GetPromptOptions {
	name: string;
	branch?: string;
	version?: number;
}

export interface ListPromptsOptions {
	branch?: string;
	name?: string;
}

interface RawPromptRow {
	name: string;
	branch: string;
	version: number;
	template: string;
	variables_json: string;
	model_hint: string | null;
	created_at: string;
}

function rowToPrompt(row: RawPromptRow): PromptRecord {
	let variables: string[] = [];
	try {
		const parsed = JSON.parse(row.variables_json);
		if (Array.isArray(parsed)) {
			variables = parsed.map(String);
		}
	} catch {
		variables = [];
	}

	return {
		name: row.name,
		branch: row.branch,
		version: Number(row.version),
		template: row.template,
		variables,
		modelHint: row.model_hint ?? null,
		createdAt: row.created_at,
	};
}

export function extractPromptVariables(template: string): string[] {
	const vars = new Set<string>();
	const regex = /\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g;
	let match: RegExpExecArray | null = regex.exec(template);
	while (match !== null) {
		if (match[1]) {
			vars.add(match[1]);
		}
		match = regex.exec(template);
	}
	return [...vars];
}

export function renderPrompt(
	template: string,
	vars: Record<string, unknown> = {},
): string {
	return template.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (full, key: string) => {
		if (Object.prototype.hasOwnProperty.call(vars, key) && vars[key] !== undefined) {
			const value = vars[key];
			return typeof value === "string" ? value : JSON.stringify(value);
		}
		return full;
	});
}

export class PromptStore {
	async init(conn: SqlExecutor): Promise<void> {
		await conn.execute(`
			CREATE TABLE IF NOT EXISTS _cakebase_ai_prompts (
				name TEXT NOT NULL,
				branch TEXT NOT NULL DEFAULT 'main',
				version INTEGER NOT NULL,
				template TEXT NOT NULL,
				variables_json TEXT NOT NULL DEFAULT '[]',
				model_hint TEXT,
				created_at TEXT NOT NULL,
				PRIMARY KEY (name, branch, version)
			)
		`);
	}

	async savePrompt(conn: SqlExecutor, input: SavePromptInput): Promise<PromptRecord> {
		await this.init(conn);
		const branch = input.branch ?? "main";
		const variables = input.variables ?? extractPromptVariables(input.template);
		const modelHint = input.modelHint ?? null;
		const createdAt = new Date().toISOString();

		let version = input.version;
		if (version === undefined) {
			const res = await conn.query<{ max_ver: number | null }>(
				`SELECT MAX(version) AS max_ver FROM _cakebase_ai_prompts WHERE name = ? AND branch = ?`,
				[input.name, branch],
			);
			const current = res.rows[0]?.max_ver;
			version = current !== null && current !== undefined ? Number(current) + 1 : 1;
		}

		await conn.execute(
			`INSERT INTO _cakebase_ai_prompts (name, branch, version, template, variables_json, model_hint, created_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?)`,
			[
				input.name,
				branch,
				version,
				input.template,
				JSON.stringify(variables),
				modelHint,
				createdAt,
			],
		);

		return {
			name: input.name,
			branch,
			version,
			template: input.template,
			variables,
			modelHint,
			createdAt,
		};
	}

	async getPrompt(conn: SqlExecutor, opts: GetPromptOptions): Promise<PromptRecord | null> {
		await this.init(conn);
		const requestedBranch = opts.branch ?? "main";

		const findOnBranch = async (branch: string): Promise<PromptRecord | null> => {
			if (opts.version !== undefined) {
				const res = await conn.query<RawPromptRow>(
					`SELECT name, branch, version, template, variables_json, model_hint, created_at
					 FROM _cakebase_ai_prompts
					 WHERE name = ? AND branch = ? AND version = ?
					 LIMIT 1`,
					[opts.name, branch, opts.version],
				);
				return res.rows[0] ? rowToPrompt(res.rows[0]) : null;
			}

			const res = await conn.query<RawPromptRow>(
				`SELECT name, branch, version, template, variables_json, model_hint, created_at
				 FROM _cakebase_ai_prompts
				 WHERE name = ? AND branch = ?
				 ORDER BY version DESC
				 LIMIT 1`,
				[opts.name, branch],
			);
			return res.rows[0] ? rowToPrompt(res.rows[0]) : null;
		};

		const branchMatch = await findOnBranch(requestedBranch);
		if (branchMatch) {
			return branchMatch;
		}

		if (requestedBranch !== "main") {
			return findOnBranch("main");
		}

		return null;
	}

	async listPrompts(
		conn: SqlExecutor,
		opts: ListPromptsOptions = {},
	): Promise<PromptRecord[]> {
		await this.init(conn);
		const clauses: string[] = [];
		const params: unknown[] = [];

		if (opts.branch) {
			clauses.push("branch = ?");
			params.push(opts.branch);
		}
		if (opts.name) {
			clauses.push("name = ?");
			params.push(opts.name);
		}

		const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
		const res = await conn.query<RawPromptRow>(
			`SELECT name, branch, version, template, variables_json, model_hint, created_at
			 FROM _cakebase_ai_prompts
			 ${where}
			 ORDER BY name ASC, branch ASC, version DESC`,
			params,
		);
		return res.rows.map(rowToPrompt);
	}
}
