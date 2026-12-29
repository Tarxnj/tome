import { afterEach, expect, test, vi } from "vitest";
import {
	PromptCacheWarmer,
	fauxAssistantMessage,
	supportsPromptCacheWarming,
	type Context,
	type Model,
	type SimpleStreamOptions,
} from "../src/index.ts";

const model: Model<"anthropic-messages"> = {
	id: "cache",
	name: "Cache fixture",
	provider: "fixture",
	api: "anthropic-messages",
	baseUrl: "https://fixture.invalid",
	input: ["text"],
	reasoning: false,
	contextWindow: 2_000_000,
	maxTokens: 1024,
	promptCache: { short: 300, long: 3600 },
	cost: { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 },
};
const context: Context = { messages: [{ role: "user", content: "A cached conversation", timestamp: 1 }] };
const source = { model, context, promptTokens: 1_000_000 };

afterEach(() => vi.useRealTimers());

test("advertises warming only for retention tiers with a usable refresh interval", () => {
	expect(supportsPromptCacheWarming(model, { cacheRetention: "short" })).toBe(true);
	expect(supportsPromptCacheWarming(model, { cacheRetention: "none" })).toBe(false);
	for (const promptCache of [{}, { short: 5 }, { short: 7200 }])
		expect(supportsPromptCacheWarming({ ...model, promptCache }, { cacheRetention: "short" })).toBe(false);
});

test("warming has zero timers and zero requests until explicitly enabled", async () => {
	vi.useFakeTimers();
	const request = vi.fn(async () => fauxAssistantMessage("Unused"));
	const warmer = new PromptCacheWarmer({ request });
	expect(warmer.start(source)).toBe(false);
	expect(vi.getTimerCount()).toBe(0);
	await vi.advanceTimersByTimeAsync(3_600_000);
	expect(request).not.toHaveBeenCalled();
	warmer.setEnabled(true);
	expect(warmer.start(source)).toBe(true);
	await vi.advanceTimersByTimeAsync(270_000);
	expect(request).toHaveBeenCalledTimes(1);
	await warmer.close();
});

test("refreshes an immutable transcript with a one-token limit and no request hooks or deferred work", async () => {
	vi.useFakeTimers();
	const hooks = vi.fn();
	const supplied = structuredClone(context);
	const original: SimpleStreamOptions = {
		cacheRetention: "short",
		maxTokens: 8192,
		maxRetries: 4,
		sessionId: "session",
		onPayload: hooks,
		onResponse: hooks,
		onProviderStreamEvent: hooks,
		samplingParams: { top_p: 0.8 },
	};
	const request = vi.fn(async (_model, _context, _options) => fauxAssistantMessage("Discarded"));
	const usage = vi.fn();
	const warmer = new PromptCacheWarmer({ enabled: true, request, onUsage: usage });
	expect(warmer.start({ ...source, context: supplied, options: original })).toBe(true);
	supplied.messages.push({ role: "user", content: "Do not include this later edit", timestamp: 2 });
	if (original.samplingParams) original.samplingParams.top_p = 0.2;
	await vi.advanceTimersByTimeAsync(269_999);
	expect(request).not.toHaveBeenCalled();
	await vi.advanceTimersByTimeAsync(1);
	expect(request).toHaveBeenCalledWith(
		model,
		context,
		expect.objectContaining({
			maxTokens: 1,
			maxRetries: 0,
			disableContinuation: true,
			toolChoice: "none",
			cacheRetention: "short",
			sessionId: "session",
			samplingParams: { top_p: 0.8 },
		}),
	);
	const options = request.mock.calls[0]?.[2];
	expect(options).not.toHaveProperty("onPayload");
	expect(options).not.toHaveProperty("onResponse");
	expect(options).not.toHaveProperty("onProviderStreamEvent");
	expect(hooks).not.toHaveBeenCalled();
	expect(usage).toHaveBeenCalledTimes(1);
	expect(original.maxTokens).toBe(8192);
	expect(supplied.messages).toHaveLength(2);
	await warmer.close();
});

test("a caller or provider cannot change subsequent refresh options by editing a previous request", async () => {
	vi.useFakeTimers();
	const options = { identity: { version: "one" }, metadata: { user_id: "first" }, fetch: vi.fn() };
	const seen: unknown[] = [];
	const warmer = new PromptCacheWarmer({
		enabled: true,
		request: async (_model, _context, current) => {
			seen.push([current.identity?.version, current.metadata?.user_id, current.fetch]);
			if (current.metadata) current.metadata.user_id = "edited";
			return fauxAssistantMessage("Done");
		},
	});
	expect(warmer.start({ ...source, options })).toBe(true);
	options.identity.version = "two";
	await vi.advanceTimersByTimeAsync(540_000);
	expect(seen).toEqual([
		["one", "first", options.fetch],
		["one", "first", options.fetch],
	]);
	await warmer.close();
});

test.each([
	{ options: { cacheRetention: "none" } },
	{ options: { deferred: true } },
	{ options: { signal: AbortSignal.abort() } },
	{ options: { metadata: { callback: () => undefined } } },
	{ model: { ...model, api: "openai-completions" } },
	{ model: { ...model, promptCache: {} } },
	{ model: { ...model, reasoning: true }, options: { reasoning: "high" } },
	{ promptTokens: 100 },
	{ promptTokens: Number.NaN },
	{ requestedAt: Number.NaN },
	{ requestedAt: Number.MAX_SAFE_INTEGER },
	{ options: { cacheRetention: "long" }, phase: "idle" },
] as const)("does not send unsupported, unsafe, uneconomic, or expired refreshes %o", async (overrides) => {
	vi.useFakeTimers();
	const request = vi.fn(async () => fauxAssistantMessage("Unused"));
	const warmer = new PromptCacheWarmer({ enabled: true, request });
	expect(warmer.start({ ...source, ...overrides }, "phase" in overrides ? overrides.phase : "streaming")).toBe(false);
	await vi.advanceTimersByTimeAsync(3_600_000);
	expect(request).not.toHaveBeenCalled();
	await warmer.close();
});

test("stops the old request when replaced and ignores its late result when deciding the next refresh", async () => {
	vi.useFakeTimers();
	const gate = Promise.withResolvers<ReturnType<typeof fauxAssistantMessage>>();
	const request = vi.fn((_model: Model<string>, _context: Context, _options: SimpleStreamOptions) => gate.promise);
	const usage = vi.fn();
	const warmer = new PromptCacheWarmer({ enabled: true, request, onUsage: usage });
	warmer.start(source);
	await vi.advanceTimersByTimeAsync(270_000);
	const oldSignal = request.mock.calls[0]?.[2].signal;
	warmer.start({ ...source, context: { messages: [] } });
	expect(oldSignal?.aborted).toBe(true);
	gate.resolve(fauxAssistantMessage("Late but billed"));
	await vi.advanceTimersByTimeAsync(0);
	expect(usage).toHaveBeenCalledTimes(1);
	await vi.advanceTimersByTimeAsync(269_999);
	expect(request).toHaveBeenCalledTimes(1);
	warmer.setEnabled(false);
	await vi.advanceTimersByTimeAsync(3_600_000);
	expect(request).toHaveBeenCalledTimes(1);
	await warmer.close();
});

test("uses actual usage for idle economics and respects both lifetime limits", async () => {
	vi.useFakeTimers();
	const request = vi.fn(async () => fauxAssistantMessage("Warm"));
	const warmer = new PromptCacheWarmer({ enabled: true, request });
	warmer.start(source);
	warmer.idle(80_000);
	await vi.advanceTimersByTimeAsync(3_600_000);
	expect(request).not.toHaveBeenCalled();
	warmer.start(source);
	warmer.idle(1_000_000);
	await vi.advanceTimersByTimeAsync(1_800_000);
	expect(request).toHaveBeenCalledTimes(6);
	await vi.advanceTimersByTimeAsync(3_600_000);
	expect(request).toHaveBeenCalledTimes(6);
	warmer.start(source);
	await vi.advanceTimersByTimeAsync(3_600_000);
	expect(request).toHaveBeenCalledTimes(19);
	await vi.advanceTimersByTimeAsync(1_000_000);
	expect(request).toHaveBeenCalledTimes(19);
	await warmer.close();
});

test("cancels in-flight warming on its deadline, records partial usage, and never retries failures", async () => {
	vi.useFakeTimers();
	const usage = vi.fn();
	const request = vi.fn(
		(_model: Model<string>, _context: Context, options: SimpleStreamOptions) =>
			new Promise<ReturnType<typeof fauxAssistantMessage>>((resolve) => {
				options.signal?.addEventListener(
					"abort",
					() => resolve({ ...fauxAssistantMessage("Partial"), stopReason: "aborted" }),
					{ once: true },
				);
			}),
	);
	const warmer = new PromptCacheWarmer({ enabled: true, request, onUsage: usage });
	warmer.start(source);
	await vi.advanceTimersByTimeAsync(300_000);
	expect(request).toHaveBeenCalledTimes(1);
	expect(request.mock.calls[0]?.[2].signal?.aborted).toBe(true);
	expect(usage).toHaveBeenCalledTimes(1);
	await vi.advanceTimersByTimeAsync(3_600_000);
	expect(request).toHaveBeenCalledTimes(1);
	await warmer.close();
});

test("a closed or externally canceled warmer cannot restart", async () => {
	vi.useFakeTimers();
	const controller = new AbortController();
	const request = vi.fn(async () => fauxAssistantMessage("Unused"));
	const warmer = new PromptCacheWarmer({ enabled: true, request, signal: controller.signal });
	warmer.start(source);
	controller.abort();
	expect(warmer.start(source)).toBe(false);
	await vi.advanceTimersByTimeAsync(3_600_000);
	expect(request).not.toHaveBeenCalled();
	await warmer.close();
});

test("does not spend money after suspension passes the cache lifetime", async () => {
	vi.useFakeTimers();
	const request = vi.fn(async () => fauxAssistantMessage("Warm"));
	const onIdleUntil = vi.fn();
	const warmer = new PromptCacheWarmer({ enabled: true, request, onIdleUntil });
	expect(warmer.start(source, "idle")).toBe(true);
	expect(onIdleUntil).toHaveBeenLastCalledWith(Date.now() + 1_800_000);
	vi.setSystemTime(Date.now() + 310000);
	await vi.advanceTimersByTimeAsync(270000);
	expect(request).not.toHaveBeenCalled();
	expect(onIdleUntil).toHaveBeenLastCalledWith(0);
	await warmer.close();
});

test("counts a slow answer and usage accounting against the lifetime of the cached request", async () => {
	vi.useFakeTimers();
	const request = vi.fn(async () => fauxAssistantMessage("Warm"));
	const warmer = new PromptCacheWarmer({
		enabled: true,
		request,
		onUsage: () => new Promise<void>((resolve) => setTimeout(resolve, 40_000)),
	});
	const requestedAt = Date.now();
	await vi.advanceTimersByTimeAsync(60_000);
	expect(warmer.start({ ...source, requestedAt }, "idle")).toBe(true);
	await vi.advanceTimersByTimeAsync(210_000);
	expect(request).toHaveBeenCalledTimes(1);
	await vi.advanceTimersByTimeAsync(270_000);
	expect(request).toHaveBeenCalledTimes(2);
	expect(warmer.start({ ...source, requestedAt }, "idle")).toBe(false);
	await vi.advanceTimersByTimeAsync(300_000);
	expect(request).toHaveBeenCalledTimes(2);
	await warmer.close();
});

test("aborts a slow refresh at expiry even for lifetimes shorter than the provider timeout", async () => {
	vi.useFakeTimers();
	const request = vi.fn(
		(_model: Model<string>, _context: Context, options: SimpleStreamOptions) =>
			new Promise<ReturnType<typeof fauxAssistantMessage>>((resolve) => {
				options.signal?.addEventListener("abort", () => resolve(fauxAssistantMessage("Canceled")));
			}),
	);
	const warmer = new PromptCacheWarmer({ enabled: true, request });
	expect(warmer.start({ ...source, model: { ...model, promptCache: { short: 60 } } })).toBe(true);
	await vi.advanceTimersByTimeAsync(60_000);
	expect(request.mock.calls[0]?.[2].signal?.aborted).toBe(true);
	await warmer.close();
});

test("a host can withdraw its idle hold during registration without leaving a timer or a transcript", async () => {
	vi.useFakeTimers();
	const request = vi.fn(async () => fauxAssistantMessage("unused"));
	const onIdleUntil = vi.fn((deadline: number) => {
		if (deadline > 0) warmer.cancel();
	});
	const warmer = new PromptCacheWarmer({ enabled: true, request, onIdleUntil });
	expect(warmer.start(source, "idle")).toBe(false);
	expect(onIdleUntil).toHaveBeenLastCalledWith(0);
	expect(vi.getTimerCount()).toBe(0);
	await warmer.close();
});

test("replaces and releases per-request listeners, including during a pending refresh", async () => {
	vi.useFakeTimers();
	const first = new AbortController();
	const second = new AbortController();
	const pending = Promise.withResolvers<ReturnType<typeof fauxAssistantMessage>>();
	const request = vi.fn((_model: Model<string>, _context: Context, _options: SimpleStreamOptions) => pending.promise);
	const onUsage = vi.fn();
	const hold = vi.fn();
	const warmer = new PromptCacheWarmer({ enabled: true, request, onUsage, onIdleUntil: hold });
	warmer.idle();
	expect(warmer.start({ ...source, options: { signal: first.signal } })).toBe(true);
	expect(warmer.start({ ...source, options: { signal: second.signal } })).toBe(true);
	first.abort();
	await vi.advanceTimersByTimeAsync(270_000);
	warmer.idle();
	expect(hold).toHaveBeenCalledWith(Date.now() + 1_800_000);
	second.abort();
	expect(request.mock.calls[0]?.[2].signal?.aborted).toBe(true);
	expect(hold).toHaveBeenLastCalledWith(0);
	pending.resolve(fauxAssistantMessage("response"));
	await warmer.close();
	expect(onUsage).toHaveBeenCalledOnce();
	expect(vi.getTimerCount()).toBe(0);
});

test("provider errors end warming even when the error observer fails", async () => {
	vi.useFakeTimers();
	const error = new Error("Provider stopped.");
	const request = vi.fn(async () => {
		throw error;
	});
	const onError = vi.fn(() => {
		throw new Error("Settings closed.");
	});
	const onIdleUntil = vi.fn(() => {
		throw new Error("Worker closed.");
	});
	const warmer = new PromptCacheWarmer({ enabled: true, request, onIdleUntil, onError });
	expect(warmer.start(source, "idle")).toBe(true);
	await vi.advanceTimersByTimeAsync(600_000);
	expect(request).toHaveBeenCalledOnce();
	expect(onError).toHaveBeenCalledWith(error);
	expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: "Worker closed." }));
	expect(vi.getTimerCount()).toBe(0);
	await warmer.close();
});

test("a refresh ending in a tool request never schedules a follow-up", async () => {
	vi.useFakeTimers();
	const request = vi.fn(async () => ({ ...fauxAssistantMessage("unused"), stopReason: "toolUse" as const }));
	const warmer = new PromptCacheWarmer({ enabled: true, request });
	warmer.start(source);
	await vi.advanceTimersByTimeAsync(600_000);
	expect(request).toHaveBeenCalledOnce();
	await warmer.close();
});

test("a replaced refresh can reject late without ending its successor", async () => {
	vi.useFakeTimers();
	const first = Promise.withResolvers<ReturnType<typeof fauxAssistantMessage>>();
	const failure = new Error("Previous request stopped");
	const request = vi.fn(async () => fauxAssistantMessage("next")).mockReturnValueOnce(first.promise);
	const onError = vi.fn(async () => {
		throw new Error("Error panel closed");
	});
	const warmer = new PromptCacheWarmer({ enabled: true, request, onError });
	expect(warmer.start(source)).toBe(true);
	await vi.advanceTimersByTimeAsync(270_000);
	expect(warmer.start(source)).toBe(true);
	first.reject(failure);
	await vi.advanceTimersByTimeAsync(270_000);
	expect(onError).toHaveBeenCalledWith(failure);
	expect(request).toHaveBeenCalledTimes(2);
	await warmer.close();

	const stopped = new PromptCacheWarmer({ enabled: true, request, signal: AbortSignal.abort() });
	expect(stopped.start(source)).toBe(false);
	expect(vi.getTimerCount()).toBe(0);
	await stopped.close();
});

test("close called during request dispatch still waits for late cache usage", async () => {
	vi.useFakeTimers();
	const events: string[] = [];
	const result = Promise.withResolvers<ReturnType<typeof fauxAssistantMessage>>();
	let closing: Promise<void> | undefined;
	const warmer = new PromptCacheWarmer({
		enabled: true,
		request: () => {
			events.push("sent");
			closing = warmer.close().then(() => {
				events.push("closed");
			});
			return result.promise;
		},
		onUsage: () => {
			events.push("usage");
		},
	});
	warmer.start(source);
	await vi.advanceTimersByTimeAsync(270000);
	const waiting = [...events];
	result.resolve(fauxAssistantMessage("done"));
	await closing;
	expect(waiting).toEqual(["sent"]);
	expect(events).toEqual(["sent", "usage", "closed"]);
	expect(vi.getTimerCount()).toBe(0);
});

test("cancellation or an idle policy update before dispatch retires the queued refresh", async () => {
	vi.useFakeTimers();
	const request = vi.fn(async () => fauxAssistantMessage("ok"));
	const warmer = new PromptCacheWarmer({ enabled: true, request });
	warmer.start(source);
	vi.advanceTimersByTime(270000);
	warmer.cancel();
	await vi.advanceTimersByTimeAsync(1);
	expect(request).not.toHaveBeenCalled();
	warmer.start(source);
	vi.advanceTimersByTime(270000);
	warmer.idle();
	await vi.advanceTimersByTimeAsync(1);
	expect(request).toHaveBeenCalledOnce();
	await warmer.close();
	expect(vi.getTimerCount()).toBe(0);
});

test.each(["signal", "cancel", "replace"])(
	"a prompt retired during capture by %s never produces an extra billable request",
	async (by) => {
		vi.useFakeTimers();
		const request = vi.fn(async () => fauxAssistantMessage("unexpected"));
		const cancel = new AbortController();
		const warmer = new PromptCacheWarmer({ enabled: true, request });
		const pending: Context = {
			get messages() {
				if (by === "signal") cancel.abort();
				else if (by === "cancel") warmer.cancel();
				else warmer.start({ ...source, promptTokens: 0 });
				return context.messages;
			},
		};
		const scheduled = warmer.start({ ...source, context: pending, options: { signal: cancel.signal } });
		await vi.advanceTimersByTimeAsync(270000);
		await warmer.close();
		expect(request).not.toHaveBeenCalled();
		expect(scheduled).toBe(false);
	},
);

test("retains only the newer prompt if capture starts another eligible request", async () => {
	vi.useFakeTimers();
	const refreshed: string[] = [];
	const warmer = new PromptCacheWarmer({
		enabled: true,
		request: async (_model, snapshot) => {
			refreshed.push(snapshot.systemPrompt ?? "");
			return fauxAssistantMessage("ok");
		},
	});
	const pending: Context = {
		systemPrompt: "old",
		get messages() {
			warmer.start({ ...source, context: { ...context, systemPrompt: "new" } });
			return context.messages;
		},
	};
	expect(warmer.start({ ...source, context: pending })).toBe(false);
	await vi.advanceTimersByTimeAsync(270000);
	await warmer.close();
	expect(refreshed).toEqual(["new"]);
	expect(vi.getTimerCount()).toBe(0);
});
