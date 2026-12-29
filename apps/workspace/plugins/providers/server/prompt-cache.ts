import { randomUUID } from "node:crypto";
import { PromptCacheWarmer, supportsPromptCacheWarming, type Models, type Provider, type Usage } from "@tome/ai";
import { HttpError } from "@tome/kit/http";
import type { SqliteExecutor } from "@tome/kit/sqlite";
import type { CatalogueConnection, PromptCachePreference } from "@tome/shared";

export async function initializePromptCache(tx: SqliteExecutor) {
	await tx.exec(`CREATE TABLE IF NOT EXISTS tome_app_prompt_cache(
 provider TEXT PRIMARY KEY,
 retention TEXT NOT NULL CHECK(retention IN ('none','short','long')),
 warm INTEGER NOT NULL CHECK(warm IN (0,1) AND (warm=0 OR retention='short')),
 revision TEXT NOT NULL,
 requests INTEGER NOT NULL DEFAULT 0,
 cost REAL NOT NULL DEFAULT 0)`);
	await tx.run("INSERT INTO tome_app_migrations VALUES(28,'prompt-cache',?)", new Date().toISOString());
}

interface StoredCache {
	provider: string;
	revision: string;
	retention: PromptCachePreference["retention"];
	warm: number;
	requests: number;
	cost: number;
}
function promptTokens(usage: Usage) {
	return usage.input + usage.cacheRead + usage.cacheWrite;
}

/** One active transcript per worker. An account revision fences delayed requests from other processes. */
export class ProviderCache {
	readonly #sql: SqliteExecutor;
	readonly #models: Models;
	readonly #warmer: PromptCacheWarmer;
	readonly #allowIdleCache: boolean;
	#settings = new Map<string, StoredCache>();
	#current: StoredCache | undefined;
	#generation = 0;
	#loaded = 0;
	constructor(sql: SqliteExecutor, models: Models, onIdleUntil?: (deadline: number) => void, allowIdleCache = true) {
		this.#sql = sql;
		this.#models = models;
		this.#allowIdleCache = allowIdleCache;
		this.#warmer = new PromptCacheWarmer({
			enabled: true,
			...(onIdleUntil && { onIdleUntil }),
			request: async (model, context, options) => {
				const revision = this.#current?.revision;
				if (!revision) throw new Error("Prompt cache disabled.");
				const checkPermission = async () => {
					const row = await this.#sql.get<{ revision: string }>(
						"SELECT revision FROM tome_app_prompt_cache WHERE provider=? AND warm=1",
						model.provider,
					);
					options.signal?.throwIfAborted();
					if (row?.revision !== revision) throw new Error("Prompt cache disabled.");
				};
				await checkPermission();
				const response = await models.completeSimple(model, context, { ...options, onPayload: checkPermission });
				await this.#sql.run(
					"UPDATE tome_app_prompt_cache SET requests=requests+1,cost=cost+? WHERE provider=? AND revision=?",
					response.usage.cost.total,
					model.provider,
					revision,
				);
				return response;
			},
		});
	}

	async load() {
		const load = ++this.#loaded;
		this.cancel();
		const rows = await this.#sql.all<StoredCache>("SELECT * FROM tome_app_prompt_cache");
		if (this.#loaded === load) this.#settings = new Map(rows.map((row) => [row.provider, row]));
	}

	describe(
		provider: Provider,
		available: ReadonlySet<string>,
		usage?: Pick<StoredCache, "requests" | "cost">,
	): CatalogueConnection["promptCache"] {
		const models = provider.getModels().filter((m) => m.promptCache?.short && available.has(m.id));
		if (!models.length) return;
		const data = this.#settings.get(provider.id);
		const long = models.some((m) => m.promptCache?.long);
		const retention = data?.retention ?? (process.env.TOME_CACHE_RETENTION === "long" ? "long" : "short");
		return {
			retention: retention === "long" && !long ? "short" : retention,
			warm: data?.warm === 1,
			long,
			canWarm: models.some((m) => supportsPromptCacheWarming(m, { cacheRetention: "short" })),
			requests: usage?.requests ?? data?.requests ?? 0,
			cost: usage?.cost ?? data?.cost ?? 0,
		};
	}

	async usage() {
		const rows = await this.#sql.all<Pick<StoredCache, "provider" | "cost" | "requests">>(
			"SELECT provider,requests,cost FROM tome_app_prompt_cache",
		);
		return new Map(rows.map((row) => [row.provider, row]));
	}
	async save(id: string, options: PromptCachePreference, tiers: CatalogueConnection["promptCache"]) {
		if (!tiers) throw new HttpError(409, "This provider does not expose prompt caching.");
		if (
			(options.retention === "long" && !tiers.long) ||
			(options.warm && (!tiers.canWarm || options.retention !== "short"))
		)
			throw new HttpError(400, "Choose a supported prompt cache duration.");
		await this.#sql.run(
			`INSERT INTO tome_app_prompt_cache(provider,retention,warm,revision) VALUES(?,?,?,?) ON CONFLICT(provider) DO UPDATE SET retention=excluded.retention,warm=excluded.warm,revision=excluded.revision`,
			id,
			options.retention,
			Number(options.warm),
			randomUUID(),
		);
		await this.load();
	}

	async reset(id: string) {
		this.cancel();
		await this.#sql.run("DELETE FROM tome_app_prompt_cache WHERE provider=?", id);
		await this.load();
	}

	cancel() {
		this.#current = undefined;
		this.#generation++;
		this.#warmer.cancel();
	}

	stream: Models["streamSimple"] = (model, context, options) => {
		this.cancel();
		const saved = this.#settings.get(model.provider);
		if (!saved || !model.promptCache || options?.cacheRetention === "none")
			return this.#models.streamSimple(model, context, options);
		const cacheRetention = saved.retention === "long" && !model.promptCache.long ? "short" : saved.retention;
		const request = { ...options, cacheRetention };
		if (
			saved.warm !== 1 ||
			!options?.sessionId ||
			options.apiKey !== undefined ||
			options.headers ||
			options.env ||
			options.transformHeaders ||
			!supportsPromptCacheWarming(model, request)
		)
			return this.#models.streamSimple(model, context, request);
		const requestedAt = Date.now();
		let captured: { model: typeof model; context: typeof context };
		try {
			// An initial request has no token estimate, so its timer can start only after the reply.
			captured = structuredClone({ model, context });
		} catch {
			return this.#models.streamSimple(model, context, request);
		}
		this.#current = saved;
		const generation = this.#generation;
		const last = captured.context.messages.findLast((message) => message.role === "assistant");
		const snapshot = { ...captured, requestedAt, options: request };
		let watching = false;
		let verified = !request.onPayload;
		const stream = this.#models.streamSimple(model, context, {
			...request,
			onPayload: async (body, target) => {
				const original = request.onPayload && JSON.stringify(body);
				const sent = await request.onPayload?.(body, target);
				if (generation !== this.#generation) return sent;
				verified = !request.onPayload || original === JSON.stringify(sent ?? body);
				if (!verified) this.cancel();
				else if (last) watching = this.#warmer.start({ ...snapshot, promptTokens: promptTokens(last.usage) });
				return sent;
			},
		});
		void stream
			.result()
			.then((reply) => {
				if (this.#generation !== generation) return;
				if (!this.#allowIdleCache || !verified || request.signal?.aborted || reply.stopReason !== "stop")
					return this.cancel();
				const tokens = promptTokens(reply.usage);
				if (watching) this.#warmer.idle(tokens);
				else this.#warmer.start({ ...snapshot, promptTokens: tokens }, "idle");
			})
			.catch(() => {
				if (this.#generation === generation) this.cancel();
			});
		return stream;
	};

	close() {
		this.cancel();
		return this.#warmer.close();
	}
}
