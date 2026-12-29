import { notifyObserver } from "@tome/telemetry/observer";
import {
	CACHE_WARMING_MAX_AGE_MS,
	CACHE_WARMING_MAX_IDLE_AGE_MS,
	evaluateCacheWarming,
	getCacheWarmingDelayMs,
	getCacheWarmingRequestOptions,
	getPromptCacheTtlMs,
	isCacheWarmingReplayable,
	type CacheWarmingPhase,
} from "./cache-warming.ts";
import type { Api, AssistantMessage, Context, Model, SimpleStreamOptions, Usage } from "./types.ts";

export interface PromptCacheWarmRequest {
	readonly model: Model<Api>;
	readonly context: Context;
	readonly options?: SimpleStreamOptions;
	readonly promptTokens: number;
	/** Epoch milliseconds when the original request started. Defaults to the time of start(). */
	readonly requestedAt?: number;
}

export interface PromptCacheWarmerOptions {
	/** Defaults to false. Warming sends additional provider requests which can incur charges. */
	readonly enabled?: boolean;
	/** Send a model request without invoking tools or writing conversation entries. Honor its abort signal. */
	readonly request: (model: Model<Api>, context: Context, options: SimpleStreamOptions) => Promise<AssistantMessage>;
	/** Includes usage from errors and canceled requests. Account for it without appending a message. */
	readonly onUsage?: (model: Model<Api>, usage: Usage) => void | Promise<void>;
	/** Ask the host to retain this session for idle work. Zero releases the hold. */
	readonly onIdleUntil?: (deadline: number) => void;
	readonly onError?: (error: unknown) => void;
	readonly signal?: AbortSignal;
}

interface WarmSession {
	readonly request: PromptCacheWarmRequest;
	readonly startedAt: number;
	readonly delayMs: number;
	readonly ttlMs: number;
	phase: CacheWarmingPhase;
	promptTokens: number;
	idleAt: number | undefined;
	refreshedAt: number;
	timer: ReturnType<typeof setTimeout> | undefined;
	controller: AbortController | undefined;
	releaseSignal: (() => void) | undefined;
}

function warmingSchedule(model: Model<Api>, options?: SimpleStreamOptions) {
	if (model.api !== "anthropic-messages" || options?.deferred || !isCacheWarmingReplayable(model, options)) return;
	const ttlMs = getPromptCacheTtlMs(model, options);
	if (ttlMs === undefined) return;
	const delayMs = getCacheWarmingDelayMs(ttlMs);
	if (delayMs === undefined || delayMs >= CACHE_WARMING_MAX_AGE_MS) return;
	return { ttlMs, delayMs };
}

/** Does this retention tier allow a bounded replay within the session lifetime? */
export function supportsPromptCacheWarming(model: Model<Api>, options?: SimpleStreamOptions): boolean {
	return warmingSchedule(model, options) !== undefined;
}

function snapshotOptions(options: SimpleStreamOptions | undefined): SimpleStreamOptions {
	const {
		signal: _signal,
		telemetry: _telemetry,
		onPayload: _payload,
		onResponse: _response,
		onProviderStreamEvent: _event,
		deferred: _deferred,
		fetch,
		...rest
	} = options ?? {};
	return { ...structuredClone(rest), ...(fetch && { fetch }), toolChoice: "none" };
}

/** Own one replaceable cache-refresh timer. It never executes tools or stores model output. */
export class PromptCacheWarmer {
	readonly #options: PromptCacheWarmerOptions;
	readonly #pending = new Set<Promise<void>>();
	#enabled: boolean;
	#closed = false;
	#session: WarmSession | undefined;
	#revision = 0;
	readonly #abort = () => {
		void this.close();
	};

	constructor(options: PromptCacheWarmerOptions) {
		this.#options = options;
		this.#enabled = options.enabled === true;
		this.#closed = options.signal?.aborted === true;
		if (!this.#closed) options.signal?.addEventListener("abort", this.#abort, { once: true });
	}

	setEnabled(enabled: boolean): void {
		this.#enabled = enabled;
		if (!enabled) this.cancel();
	}

	/** Replace a previous snapshot. Returns false when no permitted refresh can fit within its lifetime. */
	start(input: PromptCacheWarmRequest, phase: CacheWarmingPhase = "streaming"): boolean {
		const revision = this.#retire();
		if (!this.#enabled || this.#closed) return false;
		const { options } = input;
		const signal = options?.signal;
		if (signal?.aborted) return false;
		const { model, promptTokens } = input;
		const schedule = warmingSchedule(model, options);
		if (!schedule || !Number.isFinite(promptTokens) || promptTokens <= 0) return false;
		const now = Date.now();
		const requestedAt = input.requestedAt ?? now;
		if (!Number.isFinite(requestedAt) || requestedAt > now || requestedAt + schedule.ttlMs <= now) return false;
		let request: PromptCacheWarmRequest;
		try {
			request = {
				model: structuredClone(model),
				context: structuredClone(input.context),
				options: snapshotOptions(options),
				promptTokens,
			};
		} catch {
			// Non-cloneable provider metadata or tool schemas cannot form an isolated replay snapshot.
			return false;
		}
		// Reading caller-owned values can synchronously cancel or replace the request.
		if (this.#revision !== revision || signal?.aborted) return false;
		const session: WarmSession = {
			request,
			startedAt: requestedAt,
			refreshedAt: requestedAt,
			...schedule,
			phase,
			promptTokens,
			idleAt: phase === "idle" ? now : undefined,
			timer: undefined,
			controller: undefined,
			releaseSignal: undefined,
		};
		this.#session = session;
		if (signal) {
			const abort = () => this.#cancelCurrent(session);
			signal.addEventListener("abort", abort, { once: true });
			session.releaseSignal = () => signal.removeEventListener("abort", abort);
		}
		return this.#schedule(session);
	}

	/** Switch to the idle cost and lifetime limits. Actual prompt usage can replace the initial estimate. */
	idle(promptTokens?: number): void {
		const session = this.#session;
		if (!session) return;
		session.phase = "idle";
		session.idleAt ??= Date.now();
		if (promptTokens !== undefined) session.promptTokens = promptTokens;
		if (session.timer !== undefined) clearTimeout(session.timer);
		session.timer = undefined;
		this.#schedule(session);
	}

	/** Invalidate the snapshot and cancel an outstanding refresh. A later start may create a new snapshot. */
	cancel(): void {
		this.#retire();
	}

	#cancelCurrent(session: WarmSession) {
		if (this.#session === session) this.cancel();
	}

	#retire() {
		const revision = ++this.#revision;
		const session = this.#session;
		this.#session = undefined;
		if (session?.timer !== undefined) clearTimeout(session.timer);
		session?.releaseSignal?.();
		session?.controller?.abort();
		if (session?.idleAt !== undefined) this.#keepUntil(0);
		return revision;
	}

	/** Stop permanently and wait until usage callbacks for requests already sent have settled. */
	async close(): Promise<void> {
		this.#closed = true;
		this.#options.signal?.removeEventListener("abort", this.#abort);
		this.cancel();
		await Promise.allSettled(this.#pending);
	}

	#expires(session: WarmSession) {
		return Math.min(
			session.startedAt + CACHE_WARMING_MAX_AGE_MS,
			session.idleAt === undefined ? Infinity : session.idleAt + CACHE_WARMING_MAX_IDLE_AGE_MS,
		);
	}
	#deadline(session: WarmSession) {
		return Math.min(session.refreshedAt + session.ttlMs, this.#expires(session));
	}
	#keepUntil(time: number) {
		notifyObserver(() => this.#options.onIdleUntil?.(time), this.#options.onError);
	}
	#schedule(session: WarmSession): boolean {
		const deadline = this.#deadline(session);
		const nextAt = Math.max(Date.now(), session.refreshedAt + session.delayMs);
		if (
			nextAt >= deadline ||
			evaluateCacheWarming(session.request.model, session.promptTokens, session.phase).action !== "warm"
		) {
			this.cancel();
			return false;
		}
		if (session.phase === "idle") this.#keepUntil(this.#expires(session));
		if (session !== this.#session) return false;
		if (session.controller) return true;
		session.timer = setTimeout(
			() => {
				session.timer = undefined;
				// Register the request before a provider can synchronously close its host.
				const pending = Promise.resolve().then(() => this.#refresh(session));
				this.#pending.add(pending);
				void pending.finally(() => this.#pending.delete(pending));
			},
			Math.max(1, nextAt - Date.now()),
		);
		return true;
	}

	async #refresh(session: WarmSession): Promise<void> {
		if (this.#session !== session || session.timer !== undefined) return;
		const requestedAt = Date.now();
		const remaining = this.#deadline(session) - requestedAt;
		if (remaining <= 0) return this.cancel();
		const controller = new AbortController();
		session.controller = controller;
		const deadline = setTimeout(() => controller.abort(), Math.min(remaining, 30_000));
		try {
			const { model, context, options } = session.request;
			const response = await this.#options.request(
				structuredClone(model),
				structuredClone(context),
				getCacheWarmingRequestOptions(snapshotOptions(options), controller.signal),
			);
			clearTimeout(deadline);
			await this.#options.onUsage?.(structuredClone(model), response.usage);
			if (this.#session !== session) return;
			if (controller.signal.aborted || (response.stopReason !== "stop" && response.stopReason !== "length")) {
				this.cancel();
				return;
			}
			session.controller = undefined;
			session.refreshedAt = requestedAt;
			this.#schedule(session);
		} catch (error) {
			this.#cancelCurrent(session);
			notifyObserver(() => this.#options.onError?.(error));
		} finally {
			clearTimeout(deadline);
		}
	}
}
