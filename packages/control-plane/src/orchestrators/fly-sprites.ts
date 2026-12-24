export interface FlySpritesAdapterOptions {
	apiToken: string;
	appName: string;
	baseUrl?: string;
	defaultIdleTimeoutMs?: number;
	fetchImpl?: typeof fetch;
}

export interface SpritePreviewInput {
	projectId: string;
	prNumber: number;
	branch: string;
	image: string;
	idleTimeoutMs?: number;
	nowMs?: number;
}

export type SpritePreviewStatus = "active" | "hibernated" | "destroyed";

export interface SpritePreview {
	id: string;
	projectId: string;
	prNumber: number;
	branch: string;
	image: string;
	url: string;
	status: SpritePreviewStatus;
	idleTimeoutMs: number;
	createdAtMs: number;
	lastActiveAtMs: number;
}

const DEFAULT_IDLE_TIMEOUT_MS = 15 * 60 * 1000;

export class FlySpritesAdapter {
	readonly #apiToken: string;
	readonly #appName: string;
	readonly #baseUrl: string;
	readonly #defaultIdleTimeoutMs: number;
	readonly #fetch: typeof fetch;
	readonly #previews = new Map<string, SpritePreview>();

	constructor(options: FlySpritesAdapterOptions) {
		this.#apiToken = options.apiToken;
		this.#appName = options.appName;
		this.#baseUrl = (options.baseUrl ?? "https://api.sprites.dev/v1").replace(
			/\/+$/,
			"",
		);
		this.#defaultIdleTimeoutMs =
			options.defaultIdleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS;
		this.#fetch = options.fetchImpl ?? fetch;
	}

	#headers(): Record<string, string> {
		return {
			Authorization: `Bearer ${this.#apiToken}`,
			"Content-Type": "application/json",
		};
	}

	async createPreview(input: SpritePreviewInput): Promise<SpritePreview> {
		const nowMs = input.nowMs ?? Date.now();
		const id = `sprite-${input.projectId}-pr-${input.prNumber}`;
		const res = await this.#fetch(`${this.#baseUrl}/apps/${this.#appName}/sprites`, {
			method: "POST",
			headers: this.#headers(),
			body: JSON.stringify({
				id,
				image: input.image,
				metadata: {
					project_id: input.projectId,
					pr_number: String(input.prNumber),
					branch: input.branch,
				},
			}),
		});
		if (!res.ok) {
			throw new Error(`FlySprites createPreview failed (${res.status}): ${await res.text()}`);
		}
		const data = (await res.json().catch(() => ({}))) as {
			id?: string;
			url?: string;
		};
		const spriteId = data.id ?? id;
		const preview: SpritePreview = {
			id: spriteId,
			projectId: input.projectId,
			prNumber: input.prNumber,
			branch: input.branch,
			image: input.image,
			url: data.url ?? `https://${spriteId}.sprites.dev`,
			status: "active",
			idleTimeoutMs: input.idleTimeoutMs ?? this.#defaultIdleTimeoutMs,
			createdAtMs: nowMs,
			lastActiveAtMs: nowMs,
		};
		this.#previews.set(spriteId, preview);
		return { ...preview };
	}

	touchActivity(previewId: string, nowMs = Date.now()): SpritePreview {
		const preview = this.#previews.get(previewId);
		if (!preview) {
			throw new Error(`Sprite preview "${previewId}" not found`);
		}
		preview.lastActiveAtMs = nowMs;
		return { ...preview };
	}

	async hibernateIdlePreviews(nowMs = Date.now()): Promise<SpritePreview[]> {
		const hibernated: SpritePreview[] = [];
		for (const preview of this.#previews.values()) {
			if (preview.status !== "active") continue;
			if (nowMs - preview.lastActiveAtMs >= preview.idleTimeoutMs) {
				const res = await this.#fetch(
					`${this.#baseUrl}/apps/${this.#appName}/sprites/${preview.id}/hibernate`,
					{
						method: "POST",
						headers: this.#headers(),
					},
				);
				if (!res.ok) {
					throw new Error(
						`FlySprites hibernate failed (${res.status}) for "${preview.id}": ${await res.text()}`,
					);
				}
				preview.status = "hibernated";
				hibernated.push({ ...preview });
			}
		}
		return hibernated;
	}

	async wakePreview(
		previewId: string,
		nowMs = Date.now(),
	): Promise<SpritePreview> {
		const preview = this.#previews.get(previewId);
		if (!preview) {
			throw new Error(`Sprite preview "${previewId}" not found`);
		}
		const res = await this.#fetch(
			`${this.#baseUrl}/apps/${this.#appName}/sprites/${preview.id}/wake`,
			{
				method: "POST",
				headers: this.#headers(),
			},
		);
		if (!res.ok) {
			throw new Error(`FlySprites wake failed (${res.status}): ${await res.text()}`);
		}
		preview.status = "active";
		preview.lastActiveAtMs = nowMs;
		return { ...preview };
	}

	async destroyPreview(previewId: string): Promise<void> {
		const preview = this.#previews.get(previewId);
		const res = await this.#fetch(
			`${this.#baseUrl}/apps/${this.#appName}/sprites/${previewId}`,
			{
				method: "DELETE",
				headers: this.#headers(),
			},
		);
		if (!res.ok && res.status !== 404) {
			throw new Error(`FlySprites destroy failed (${res.status}): ${await res.text()}`);
		}
		if (preview) {
			preview.status = "destroyed";
			this.#previews.delete(previewId);
		}
	}

	listPreviews(projectId?: string): SpritePreview[] {
		const list = Array.from(this.#previews.values());
		if (!projectId) return list.map((p) => ({ ...p }));
		return list
			.filter((p) => p.projectId === projectId)
			.map((p) => ({ ...p }));
	}
}
