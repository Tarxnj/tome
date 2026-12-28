import { interruptibleBody } from "../src/internal/stream-cleanup.ts";
import { extractDiagnosticError } from "../src/utils/diagnostics.ts";
import { afterEach, expect, test, vi } from "vitest";
import { fauxAssistantMessage } from "../src/index.ts";
import { lazyOAuth } from "../src/auth/methods.ts";
import { EventStream } from "../src/utils/event-stream.ts";
import { getOverflowPatterns, isContextOverflow, isRecoverableLength } from "../src/utils/overflow.ts";
import { retryAssistantCall, retryDelayMs } from "../src/utils/retry.ts";

afterEach(() => vi.useRealTimers());

test("the queue preserves empty values in order across batches", async () => {
	const stream = new EventStream<number | undefined | null, string>(() => false, String);
	const reader = stream[Symbol.asyncIterator]();
	stream.push(undefined);
	stream.push(0);
	expect(await reader.next()).toEqual({ value: undefined, done: false });
	stream.push(null);
	stream.push(2);
	stream.end("finished");
	for (const value of [0, null, 2]) expect(await reader.next()).toEqual({ value, done: false });
	expect(await reader.next()).toEqual({ value: undefined, done: true });
	expect(await stream.result()).toBe("finished");
});

test("ending an event stream releases every waiting reader and ignores later events", async () => {
	const stream = new EventStream<number, string>(() => false, String);
	const first = stream[Symbol.asyncIterator](),
		second = stream[Symbol.asyncIterator]();
	const waiting = [first.next(), second.next()];
	stream.end("closed");
	expect(await Promise.all(waiting)).toEqual([
		{ value: undefined, done: true },
		{ value: undefined, done: true },
	]);
	expect(await stream.result()).toBe("closed");
	stream.push(42);
	expect(await stream[Symbol.asyncIterator]().next()).toEqual({ value: undefined, done: true });
});

test.each(["stop", "aborted", "error"] as const)(
	"a retry that settles as %s reports one terminal callback",
	async (stopReason) => {
		vi.useFakeTimers();
		const initial = fauxAssistantMessage([], { stopReason: "error", errorMessage: "503 service unavailable" });
		const final = fauxAssistantMessage([], {
			stopReason,
			...(stopReason === "error" ? { errorMessage: "payment required" } : {}),
		});
		const produce = vi.fn().mockResolvedValueOnce(initial).mockResolvedValueOnce(final);
		const scheduled = vi.fn(),
			started = vi.fn(),
			finished = vi.fn();
		const running = retryAssistantCall(produce, { enabled: true, maxRetries: 3, baseDelayMs: 25 }, undefined, {
			onRetryScheduled: scheduled,
			onRetryAttemptStart: started,
			onRetryFinished: finished,
		});
		await vi.advanceTimersByTimeAsync(25);
		expect(await running).toBe(final);
		expect(produce).toHaveBeenCalledTimes(2);
		expect(scheduled).toHaveBeenCalledExactlyOnceWith(1, 3, 25, "503 service unavailable");
		expect(started).toHaveBeenCalledOnce();
		expect(finished.mock.calls).toEqual([
			stopReason === "stop" ? [true, 1] : stopReason === "aborted" ? [false, 1] : [false, 1, "payment required"],
		]);
		expect(vi.getTimerCount()).toBe(0);
	},
);

test.each(["before", "during"] as const)(
	"cancellation %s backoff prevents another provider invocation",
	async (timing) => {
		vi.useFakeTimers();
		const controller = new AbortController();
		const initial = fauxAssistantMessage([], { stopReason: "error", errorMessage: "503 service unavailable" });
		const produce = vi.fn(async () => initial),
			finished = vi.fn();
		const running = retryAssistantCall(
			produce,
			{ enabled: true, maxRetries: 3, baseDelayMs: 100 },
			controller.signal,
			{
				onRetryScheduled() {
					if (timing === "before") controller.abort();
				},
				onRetryFinished: finished,
			},
		);
		await vi.advanceTimersByTimeAsync(10);
		if (timing === "during") controller.abort();
		const result = await running;
		expect(result.stopReason).toBe("aborted");
		expect(result).not.toHaveProperty("errorMessage");
		expect(produce).toHaveBeenCalledTimes(1);
		expect(finished.mock.calls).toEqual([[false, 1, "503 service unavailable"]]);
		expect(vi.getTimerCount()).toBe(0);
	},
);

test("an explicit zero delay remains immediate even beyond the exponential range", () => {
	expect(retryDelayMs({ baseDelayMs: 0, maxAgentDelayMs: 60000 }, 1025)).toBe(0);
	expect(retryDelayMs({ baseDelayMs: 1, maxAgentDelayMs: 60000 }, 1025)).toBe(60000);
	expect(retryDelayMs({ baseDelayMs: Number.MIN_VALUE, maxAgentDelayMs: 60000 }, 1075)).toBe(1);
});

test("an overflowing exponential delay remains bounded by the configured maximum", () => {
	expect(retryDelayMs({ baseDelayMs: Number.MAX_VALUE, maxAgentDelayMs: 81 }, 100)).toBe(81);
});

test.each(["inside", "pending"] as const)(
	"cancellation %s the retry-start callback prevents the next producer call",
	async (timing) => {
		vi.useFakeTimers();
		const controller = new AbortController();
		const initial = fauxAssistantMessage([], { stopReason: "error", errorMessage: "503 service unavailable" });
		const produce = vi.fn(async () => initial),
			finished = vi.fn(),
			release = Promise.withResolvers<void>();
		const running = retryAssistantCall(
			produce,
			{ enabled: true, maxRetries: 3, baseDelayMs: 10 },
			controller.signal,
			{
				async onRetryAttemptStart() {
					if (timing === "inside") controller.abort();
					else await release.promise;
				},
				onRetryFinished: finished,
			},
		);
		await vi.advanceTimersByTimeAsync(10);
		if (timing === "pending") {
			controller.abort();
			release.resolve();
		}
		const result = await running;
		expect(result.stopReason).toBe("aborted");
		expect(result).not.toHaveProperty("errorMessage");
		expect(produce).toHaveBeenCalledTimes(1);
		expect(finished.mock.calls).toEqual([[false, 1, "503 service unavailable"]]);
		expect(vi.getTimerCount()).toBe(0);
	},
);

test("output exhaustion is recoverable only when the requested output ceiling can still increase", () => {
	const message = fauxAssistantMessage([], { stopReason: "length" });
	message.usage.output = 12;
	expect(isRecoverableLength(message, 13)).toBe(true);
	expect(isRecoverableLength(message, 12)).toBe(false);
	expect(isRecoverableLength(message, 0)).toBe(false);
	message.stopReason = "stop";
	expect(isRecoverableLength(message, 13)).toBe(false);
});

test("overflow pattern snapshots are detached and transient provider errors do not trigger compaction", () => {
	const patterns = getOverflowPatterns();
	patterns.length = 0;
	expect(getOverflowPatterns().length).toBeGreaterThan(0);
	const message = fauxAssistantMessage([], {
		stopReason: "error",
		errorMessage: "413 (no body)",
	});
	message.provider = "cerebras";
	expect(isContextOverflow(message)).toBe(true);
	message.errorMessage = "Throttling error: too many tokens";
	expect(isContextOverflow(message)).toBe(false);
});

test("terminal push settles every waiting reader and result-less end() rejects result()", async () => {
	const terminalStream = new EventStream<number, number>(
		(n) => n === 99,
		(n) => n,
	);
	const r1 = terminalStream[Symbol.asyncIterator]();
	const r2 = terminalStream[Symbol.asyncIterator]();
	const p1 = r1.next();
	const p2 = r2.next();
	terminalStream.push(99);
	expect(await Promise.all([p1, p2])).toEqual([
		{ value: 99, done: false },
		{ value: undefined, done: true },
	]);
	expect(await terminalStream.result()).toBe(99);

	const emptyStream = new EventStream<number, string>(() => false, String);
	const pendingResult = emptyStream.result();
	emptyStream.end();
	await expect(pendingResult).rejects.toThrow("EventStream ended without a result");

	const lateStream = new EventStream<number, string>(() => false, String);
	lateStream.end();
	await expect(lateStream.result()).rejects.toThrow("EventStream ended without a result");
});

test("fractional baseDelayMs follows the exponential curve instead of jumping to maxAgentDelayMs", () => {
	expect(retryDelayMs({ baseDelayMs: 25.5, maxAgentDelayMs: 30_000 }, 1)).toBe(25.5);
	expect(retryDelayMs({ baseDelayMs: 25.5, maxAgentDelayMs: 30_000 }, 2)).toBe(51);
	expect(retryDelayMs({ baseDelayMs: 25.5, maxAgentDelayMs: 30_000 }, 3)).toBe(102);
});

test("lazyOAuth clears a rejected load promise so subsequent calls retry while deduplicating concurrent loads", async () => {
	let calls = 0;
	const adapter = lazyOAuth({
		name: "flaky-oauth",
		async load() {
			calls++;
			if (calls === 1) throw new Error("transient load failure");
			return {
				name: "flaky-oauth",
				login: async () => ({ type: "oauth", access: "a", refresh: "r", expires: Date.now() + 1000 }),
				refresh: async (c) => c,
				toAuth: async () => ({ apiKey: "tok" }),
			};
		},
	});
	await expect(adapter.toAuth({ type: "oauth", access: "a", refresh: "r", expires: 1 })).rejects.toThrow(
		"transient load failure",
	);
	const [auth1, auth2] = await Promise.all([
		adapter.toAuth({ type: "oauth", access: "a", refresh: "r", expires: 1 }),
		adapter.toAuth({ type: "oauth", access: "a", refresh: "r", expires: 1 }),
	]);
	expect(auth1).toEqual({ apiKey: "tok" });
	expect(auth2).toEqual({ apiKey: "tok" });
	expect(calls).toBe(2);
});

test.each(["onRetryScheduled", "onRetryAttemptStart"] as const)(
	"a pending %s cannot hold a cancelled retry",
	async (hook) => {
		const controller = new AbortController();
		const initial = fauxAssistantMessage([], { stopReason: "error", errorMessage: "503 service unavailable" });
		const produce = vi.fn(async () => initial),
			finished = vi.fn();
		const entered = Promise.withResolvers<void>(),
			release = Promise.withResolvers<void>();
		const pending = retryAssistantCall(produce, { enabled: true, maxRetries: 1, baseDelayMs: 0 }, controller.signal, {
			[hook]() {
				entered.resolve();
				return release.promise;
			},
			onRetryFinished: finished,
		});
		await entered.promise;
		controller.abort();
		try {
			const result = await Promise.race([pending, new Promise<void>((resolve) => setImmediate(resolve))]);
			expect(result).toMatchObject({ stopReason: "aborted" });
			expect(finished).toHaveBeenCalledExactlyOnceWith(false, 1, initial.errorMessage);
			expect(produce).toHaveBeenCalledOnce();
		} finally {
			release.resolve();
			await pending;
		}
	},
);

test("keeps nonfinite retry inputs within the default or configured cap", () => {
	expect(retryDelayMs({ baseDelayMs: 100, maxAgentDelayMs: Infinity }, 20)).toBe(60_000);
	expect(retryDelayMs({ baseDelayMs: NaN, maxAgentDelayMs: 1500 }, 1)).toBe(1500);
});
test("releases an already cancelled response body and keeps the original reason", async () => {
	const why = new Error("disconnected");
	const cancel = vi.fn();
	const upstream = new Response(new ReadableStream({ cancel }));
	const wrapped = interruptibleBody(upstream, AbortSignal.abort(why));
	await expect(wrapped.text()).rejects.toBe(why);
	expect(cancel).toHaveBeenCalledWith(why);
	expect(upstream.body?.locked).toBe(false);
});
test("keeps anonymous errors with empty messages readable", () => {
	const error = new Error();
	error.name = "";
	expect(extractDiagnosticError(error).message).toBe("Error");
});
