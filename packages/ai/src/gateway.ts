import type { SqlExecutor } from "@cakebase/db";
import { type PromptStore, renderPrompt } from "./prompts.ts";

export type AiProviderName = "gemini" | "claude" | "openai" | "local";

export interface AiMessage {
	role: "system" | "user" | "assistant";
	content: string;
}

export interface AiProviderConfig {
	apiKey?: string;
	baseUrl?: string;
	defaultModel?: string;
}

export type FetchLike = (
	input: string | URL | Request,
	init?: RequestInit,
) => Promise<Response>;

export interface AiGatewayOptions {
	providers?: Partial<Record<AiProviderName, AiProviderConfig>>;
	defaultProviders?: AiProviderName[];
	prompts?: PromptStore;
	fetchImpl?: FetchLike;
}

export interface TenantBudgetInput {
	tenantId: string;
	branch?: string;
	maxTokens: number;
	periodMs?: number;
}

export interface TenantUsage {
	tenantId: string;
	branch: string;
	tokensUsed: number;
	maxTokens: number | null;
	remaining: number | null;
	requests: number;
}

export interface AiCompleteInput {
	tenantId: string;
	branch?: string;
	prompt?: string;
	promptVersion?: number;
	messages?: AiMessage[];
	providers?: AiProviderName[];
	model?: string;
	maxTokens?: number;
	variables?: Record<string, unknown>;
}

export interface AiCompleteResult {
	provider: AiProviderName;
	model: string;
	text: string;
	promptTokens: number;
	completionTokens: number;
	totalTokens: number;
	latencyMs: number;
	attemptedProviders: AiProviderName[];
	promptVersion?: number;
	promptBranch?: string;
}

export class BudgetExceededError extends Error {
	readonly status = 429;
	readonly tenantId: string;
	readonly branch: string;
	readonly tokensUsed: number;
	readonly maxTokens: number;

	constructor(tenantId: string, branch: string, tokensUsed: number, maxTokens: number) {
		super(
			`AI token budget exceeded for tenant '${tenantId}' on branch '${branch}' (${tokensUsed}/${maxTokens} tokens used)`,
		);
		this.name = "BudgetExceededError";
		this.tenantId = tenantId;
		this.branch = branch;
		this.tokensUsed = tokensUsed;
		this.maxTokens = maxTokens;
	}
}

export class AiGatewayError extends Error {
	readonly status = 502;
	readonly attemptedProviders: AiProviderName[];
	readonly errors: Record<string, string>;

	constructor(
		message: string,
		attemptedProviders: AiProviderName[],
		errors: Record<string, string>,
	) {
		super(message);
		this.name = "AiGatewayError";
		this.attemptedProviders = attemptedProviders;
		this.errors = errors;
	}
}

interface ProviderCallResult {
	text: string;
	model: string;
	promptTokens: number;
	completionTokens: number;
	totalTokens: number;
}

const DEFAULT_PROVIDER_MODELS: Record<AiProviderName, string> = {
	openai: "gpt-4o-mini",
	claude: "claude-3-5-sonnet-latest",
	gemini: "gemini-2.0-flash",
	local: "local-default",
};

const DEFAULT_PROVIDER_URLS: Record<AiProviderName, string> = {
	openai: "https://api.openai.com/v1/chat/completions",
	claude: "https://api.anthropic.com/v1/messages",
	gemini: "https://generativelanguage.googleapis.com/v1beta/models",
	local: "http://127.0.0.1:11434/v1/chat/completions",
};

function estimateTokens(text: string): number {
	return Math.max(1, Math.ceil(text.length / 4));
}

function estimateMessagesTokens(messages: AiMessage[]): number {
	let total = 0;
	for (const m of messages) {
		total += estimateTokens(m.content);
	}
	return total;
}

function isRetryableStatus(status: number): boolean {
	return status === 429 || status >= 500;
}

class ProviderRequestError extends Error {
	readonly retryable: boolean;

	constructor(message: string, retryable: boolean) {
		super(message);
		this.name = "ProviderRequestError";
		this.retryable = retryable;
	}
}

export class AiGateway {
	private readonly providers: Partial<Record<AiProviderName, AiProviderConfig>>;
	private readonly defaultProviders: AiProviderName[];
	private readonly prompts?: PromptStore;
	private readonly fetchImpl: FetchLike;

	constructor(opts: AiGatewayOptions = {}) {
		this.providers = opts.providers ?? {};
		this.defaultProviders = opts.defaultProviders ?? ["openai", "claude", "gemini", "local"];
		this.prompts = opts.prompts;
		this.fetchImpl = opts.fetchImpl ?? fetch;
	}

	async init(conn: SqlExecutor): Promise<void> {
		await conn.execute(`
			CREATE TABLE IF NOT EXISTS _cakebase_ai_budgets (
				tenant_id TEXT NOT NULL,
				branch TEXT NOT NULL DEFAULT 'main',
				max_tokens INTEGER NOT NULL,
				period_ms INTEGER,
				updated_at TEXT NOT NULL,
				PRIMARY KEY (tenant_id, branch)
			)
		`);
		await conn.execute(`
			CREATE TABLE IF NOT EXISTS _cakebase_ai_usage (
				id TEXT PRIMARY KEY,
				tenant_id TEXT NOT NULL,
				branch TEXT NOT NULL DEFAULT 'main',
				provider TEXT NOT NULL,
				model TEXT NOT NULL,
				prompt_tokens INTEGER NOT NULL,
				completion_tokens INTEGER NOT NULL,
				total_tokens INTEGER NOT NULL,
				latency_ms INTEGER NOT NULL,
				created_at_ms INTEGER NOT NULL
			)
		`);
	}

	async setTenantBudget(conn: SqlExecutor, input: TenantBudgetInput): Promise<void> {
		await this.init(conn);
		const branch = input.branch ?? "main";
		const updatedAt = new Date().toISOString();
		const maxTokens = Math.max(0, Math.floor(input.maxTokens));
		const periodMs = input.periodMs !== undefined ? Math.max(1, Math.floor(input.periodMs)) : null;

		const existing = await conn.query<{ tenant_id: string }>(
			`SELECT tenant_id FROM _cakebase_ai_budgets WHERE tenant_id = ? AND branch = ? LIMIT 1`,
			[input.tenantId, branch],
		);

		if (existing.rows.length > 0) {
			await conn.execute(
				`UPDATE _cakebase_ai_budgets
				 SET max_tokens = ?, period_ms = ?, updated_at = ?
				 WHERE tenant_id = ? AND branch = ?`,
				[maxTokens, periodMs, updatedAt, input.tenantId, branch],
			);
		} else {
			await conn.execute(
				`INSERT INTO _cakebase_ai_budgets (tenant_id, branch, max_tokens, period_ms, updated_at)
				 VALUES (?, ?, ?, ?, ?)`,
				[input.tenantId, branch, maxTokens, periodMs, updatedAt],
			);
		}
	}

	async getTenantUsage(
		conn: SqlExecutor,
		opts: { tenantId: string; branch?: string },
	): Promise<TenantUsage> {
		await this.init(conn);
		const branch = opts.branch ?? "main";

		const budgetRes = await conn.query<{ max_tokens: number; period_ms: number | null }>(
			`SELECT max_tokens, period_ms FROM _cakebase_ai_budgets WHERE tenant_id = ? AND branch = ? LIMIT 1`,
			[opts.tenantId, branch],
		);

		const budgetRow = budgetRes.rows[0];
		const maxTokens = budgetRow ? Number(budgetRow.max_tokens) : null;
		const periodMs = budgetRow && budgetRow.period_ms !== null ? Number(budgetRow.period_ms) : null;

		let usageSql = `
			SELECT
				COALESCE(SUM(total_tokens), 0) AS tokens_used,
				COUNT(*) AS requests
			FROM _cakebase_ai_usage
			WHERE tenant_id = ? AND branch = ?
		`;
		const usageParams: unknown[] = [opts.tenantId, branch];

		if (periodMs !== null) {
			usageSql += " AND created_at_ms >= ?";
			usageParams.push(Date.now() - periodMs);
		}

		const usageRes = await conn.query<{ tokens_used: number | string; requests: number | string }>(
			usageSql,
			usageParams,
		);
		const tokensUsed = Number(usageRes.rows[0]?.tokens_used ?? 0);
		const requests = Number(usageRes.rows[0]?.requests ?? 0);
		const remaining = maxTokens !== null ? Math.max(0, maxTokens - tokensUsed) : null;

		return {
			tenantId: opts.tenantId,
			branch,
			tokensUsed,
			maxTokens,
			remaining,
			requests,
		};
	}

	async complete(conn: SqlExecutor, input: AiCompleteInput): Promise<AiCompleteResult> {
		await this.init(conn);
		const branch = input.branch ?? "main";

		// 1. Hard budget check BEFORE calling any upstream provider
		const usage = await this.getTenantUsage(conn, {
			tenantId: input.tenantId,
			branch,
		});
		if (usage.maxTokens !== null && usage.tokensUsed >= usage.maxTokens) {
			throw new BudgetExceededError(
				input.tenantId,
				branch,
				usage.tokensUsed,
				usage.maxTokens,
			);
		}

		// 2. Resolve optional versioned prompt template
		let messages: AiMessage[] = [...(input.messages ?? [])];
		let modelHint: string | undefined;
		let promptVersion: number | undefined;
		let promptBranch: string | undefined;

		if (input.prompt && this.prompts) {
			const record = await this.prompts.getPrompt(conn, {
				name: input.prompt,
				branch,
				version: input.promptVersion,
			});
			if (record) {
				const rendered = renderPrompt(record.template, input.variables ?? {});
				messages = [{ role: "system", content: rendered }, ...messages];
				if (record.modelHint) {
					modelHint = record.modelHint;
				}
				promptVersion = record.version;
				promptBranch = record.branch;
			}
		}

		if (messages.length === 0) {
			throw new AiGatewayError("No messages provided for completion", [], {});
		}

		// 3. Try providers in order with automatic fallback
		const providerOrder =
			input.providers && input.providers.length > 0
				? input.providers
				: this.defaultProviders;

		const attemptedProviders: AiProviderName[] = [];
		const errors: Record<string, string> = {};
		const startMs = Date.now();

		for (const provider of providerOrder) {
			attemptedProviders.push(provider);
			const config = this.providers[provider] ?? {};
			const model =
				input.model ?? modelHint ?? config.defaultModel ?? DEFAULT_PROVIDER_MODELS[provider];

			try {
				const result = await this.callProvider(
					provider,
					config,
					model,
					messages,
					input.maxTokens,
				);
				const latencyMs = Math.max(0, Date.now() - startMs);

				await conn.execute(
					`INSERT INTO _cakebase_ai_usage (
						id, tenant_id, branch, provider, model,
						prompt_tokens, completion_tokens, total_tokens,
						latency_ms, created_at_ms
					) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
					[
						crypto.randomUUID(),
						input.tenantId,
						branch,
						provider,
						result.model,
						result.promptTokens,
						result.completionTokens,
						result.totalTokens,
						latencyMs,
						Date.now(),
					],
				);

				return {
					provider,
					model: result.model,
					text: result.text,
					promptTokens: result.promptTokens,
					completionTokens: result.completionTokens,
					totalTokens: result.totalTokens,
					latencyMs,
					attemptedProviders,
					promptVersion,
					promptBranch,
				};
			} catch (err) {
				const message = err instanceof Error ? err.message : String(err);
				errors[provider] = message;
				if (err instanceof ProviderRequestError && !err.retryable) {
					continue;
				}
			}
		}

		throw new AiGatewayError(
			`All AI providers failed: ${attemptedProviders.map((p) => `${p}(${errors[p] ?? "error"})`).join(", ")}`,
			attemptedProviders,
			errors,
		);
	}

	private async callProvider(
		provider: AiProviderName,
		config: AiProviderConfig,
		model: string,
		messages: AiMessage[],
		maxTokens?: number,
	): Promise<ProviderCallResult> {
		const url = config.baseUrl ?? DEFAULT_PROVIDER_URLS[provider];
		const headers: Record<string, string> = {
			"Content-Type": "application/json",
		};
		let targetUrl = url;
		let body: unknown;

		if (provider === "openai" || provider === "local") {
			if (config.apiKey) {
				headers.Authorization = `Bearer ${config.apiKey}`;
			}
			body = {
				model,
				messages,
				...(maxTokens !== undefined ? { max_tokens: maxTokens } : {}),
			};
		} else if (provider === "claude") {
			if (config.apiKey) {
				headers["x-api-key"] = config.apiKey;
			}
			headers["anthropic-version"] = "2023-06-01";
			const systemMsg = messages
				.filter((m) => m.role === "system")
				.map((m) => m.content)
				.join("\n\n");
			const nonSystem = messages.filter((m) => m.role !== "system");
			body = {
				model,
				max_tokens: maxTokens ?? 1024,
				...(systemMsg ? { system: systemMsg } : {}),
				messages: nonSystem.map((m) => ({ role: m.role, content: m.content })),
			};
		} else if (provider === "gemini") {
			const base = url.replace(/\/+$/, "");
			const keyParam = config.apiKey ? `?key=${encodeURIComponent(config.apiKey)}` : "";
			targetUrl = `${base}/${encodeURIComponent(model)}:generateContent${keyParam}`;
			body = {
				contents: messages.map((m) => ({
					role: m.role === "assistant" ? "model" : "user",
					parts: [{ text: m.content }],
				})),
				...(maxTokens !== undefined
					? { generationConfig: { maxOutputTokens: maxTokens } }
					: {}),
			};
		}

		let res: Response;
		try {
			res = await this.fetchImpl(targetUrl, {
				method: "POST",
				headers,
				body: JSON.stringify(body),
			});
		} catch (err) {
			throw new ProviderRequestError(
				err instanceof Error ? err.message : "Network error",
				true,
			);
		}

		if (!res.ok) {
			const errText = await res.text().catch(() => "");
			throw new ProviderRequestError(
				`${provider} returned HTTP ${res.status}${errText ? `: ${errText.slice(0, 200)}` : ""}`,
				isRetryableStatus(res.status),
			);
		}

		const data = (await res.json()) as Record<string, unknown>;
		return this.parseProviderResponse(provider, model, messages, data);
	}

	private parseProviderResponse(
		provider: AiProviderName,
		fallbackModel: string,
		messages: AiMessage[],
		data: Record<string, unknown>,
	): ProviderCallResult {
		if (provider === "openai" || provider === "local") {
			const choices = data.choices as Array<{ message?: { content?: string } }> | undefined;
			const text = choices?.[0]?.message?.content ?? "";
			const usage = data.usage as
				| { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number }
				| undefined;
			const promptTokens = usage?.prompt_tokens ?? estimateMessagesTokens(messages);
			const completionTokens = usage?.completion_tokens ?? estimateTokens(text);
			const totalTokens = usage?.total_tokens ?? promptTokens + completionTokens;
			const model = typeof data.model === "string" ? data.model : fallbackModel;
			return { text, model, promptTokens, completionTokens, totalTokens };
		}

		if (provider === "claude") {
			const content = data.content as Array<{ text?: string }> | undefined;
			const text = content?.[0]?.text ?? "";
			const usage = data.usage as
				| { input_tokens?: number; output_tokens?: number }
				| undefined;
			const promptTokens = usage?.input_tokens ?? estimateMessagesTokens(messages);
			const completionTokens = usage?.output_tokens ?? estimateTokens(text);
			const model = typeof data.model === "string" ? data.model : fallbackModel;
			return {
				text,
				model,
				promptTokens,
				completionTokens,
				totalTokens: promptTokens + completionTokens,
			};
		}

		// gemini
		const candidates = data.candidates as
			| Array<{ content?: { parts?: Array<{ text?: string }> } }>
			| undefined;
		const text = candidates?.[0]?.content?.parts?.[0]?.text ?? "";
		const usage = data.usageMetadata as
			| { promptTokenCount?: number; candidatesTokenCount?: number; totalTokenCount?: number }
			| undefined;
		const promptTokens = usage?.promptTokenCount ?? estimateMessagesTokens(messages);
		const completionTokens = usage?.candidatesTokenCount ?? estimateTokens(text);
		const totalTokens = usage?.totalTokenCount ?? promptTokens + completionTokens;
		return { text, model: fallbackModel, promptTokens, completionTokens, totalTokens };
	}
}
