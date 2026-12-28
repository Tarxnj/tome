import { expect, it, vi } from "vitest";
import { retryProviderRequest } from "../src/utils/provider-retry.ts";

it("stops before contacting a provider when the caller has already cancelled", async () => {
	let requests = 0;
	const signal = AbortSignal.abort();
	await expect(retryProviderRequest(async () => ++requests, { signal })).rejects.toMatchObject({ name: "AbortError" });
	expect(requests).toBe(0);
});

it.each([NaN, Infinity, -1, 0.5, Number.MAX_SAFE_INTEGER + 1])(
	"rejects an invalid retry limit %s before sending a request",
	async (maxRetries) => {
		let requests = 0;
		await expect(retryProviderRequest(async () => ++requests, { maxRetries })).rejects.toThrow(/maxRetries/);
		expect(requests).toBe(0);
	},
);

it.each([NaN, Infinity, -Infinity, -1])(
	"rejects an invalid server delay limit %s before sending a request",
	async (maxRetryDelayMs) => {
		const request = vi.fn(async () => "done");
		await expect(retryProviderRequest(request, { maxRetryDelayMs })).rejects.toThrow(/maxRetryDelayMs/);
		expect(request).not.toHaveBeenCalled();
	},
);

it.each([0, 2_147_483_658])("preserves a long server wait with limit %s", async (maxRetryDelayMs) => {
	vi.useFakeTimers();
	try {
		let calls = 0;
		const pending = retryProviderRequest(
			async () => {
				if (++calls === 1)
					throw Object.assign(new Error("Busy"), {
						status: 429,
						headers: new Headers({ "retry-after-ms": "2147483657" }),
					});
				return "completed";
			},
			{ maxRetries: 1, maxRetryDelayMs },
		);
		await vi.advanceTimersByTimeAsync(2_147_483_656);
		expect(calls).toBe(1);
		await vi.advanceTimersByTimeAsync(1);
		expect(await pending).toBe("completed");
		expect(calls).toBe(2);
		expect(vi.getTimerCount()).toBe(0);
	} finally {
		vi.useRealTimers();
	}
});

it("does not retry a failed request when retry options are omitted", async () => {
	const failure = Object.assign(new Error("Unavailable"), { status: 503, headers: new Headers() });
	let calls = 0;
	await expect(
		retryProviderRequest(async () => {
			calls++;
			throw failure;
		}),
	).rejects.toBe(failure);
	expect(calls).toBe(1);
});

it("cancelling a scheduled provider retry rejects without starting another request", async () => {
	const controller = new AbortController();
	let calls = 0;
	const pending = retryProviderRequest(
		async () => {
			calls++;
			throw Object.assign(new Error("Busy"), { status: 429, headers: new Headers({ "retry-after-ms": "10000" }) });
		},
		{ maxRetries: 1, signal: controller.signal },
	);
	const rejected = expect(pending).rejects.toMatchObject({ name: "AbortError" });
	await new Promise<void>((resolve) => setImmediate(resolve));
	controller.abort();
	await rejected;
	expect(calls).toBe(1);
});

it("awaits the failed-response observer before retrying", async () => {
	let calls = 0;
	const order: string[] = [];
	const error = Object.assign(new Error("Busy"), { status: 429, headers: new Headers({ "retry-after-ms": "0" }) });
	const result = await retryProviderRequest(
		async () => {
			order.push("request");
			if (++calls === 1) throw error;
			return "completed";
		},
		{
			maxRetries: 1,
			async onErrorResponse(response) {
				expect(response).toEqual({ status: 429, headers: { "retry-after-ms": "0" } });
				await Promise.resolve();
				order.push("observed");
			},
		},
	);
	expect({ result, calls }).toEqual({ result: "completed", calls: 2 });
	expect(order).toEqual(["request", "observed", "request"]);
});

it("uses the millisecond retry header without reading the fallback header", async () => {
	class RetryHeaders extends Headers {
		override get(name: string): string | null {
			if (name === "retry-after") throw new Error("Fallback header must not be read");
			return super.get(name);
		}
	}
	let calls = 0;
	const value = await retryProviderRequest(
		async () => {
			if (++calls === 1)
				throw Object.assign(new Error("Try again"), {
					status: 429,
					headers: new RetryHeaders({ "retry-after-ms": "0" }),
				});
			return "completed";
		},
		{ maxRetries: 1 },
	);
	expect(value).toBe("completed");
	expect(calls).toBe(2);
});

it("cancels while the failed-response observer is pending without sending another request", async () => {
	const controller = new AbortController();
	const observer = Promise.withResolvers<void>();
	const started = Promise.withResolvers<void>();
	let calls = 0;
	const result = retryProviderRequest(
		async () => {
			calls++;
			throw Object.assign(new Error("Overloaded"), { status: 503, headers: new Headers({ "retry-after-ms": "0" }) });
		},
		{
			signal: controller.signal,
			maxRetries: 1,
			onErrorResponse() {
				started.resolve();
				return observer.promise;
			},
		},
	).catch((error: unknown) => error);
	await started.promise;
	controller.abort();
	try {
		expect(await Promise.race([result, new Promise<void>((resolve) => setImmediate(resolve))])).toMatchObject({
			name: "AbortError",
		});
	} finally {
		observer.resolve();
		await result;
	}
	expect(calls).toBe(1);
});

it("honors a synchronous stop from the error observer even on a final response", async () => {
	const stop = new AbortController();
	const failed = Object.assign(new Error("unavailable"), { status: 503, headers: new Headers() });
	await expect(
		retryProviderRequest(
			async () => {
				throw failed;
			},
			{ signal: stop.signal, onErrorResponse: () => stop.abort() },
		),
	).rejects.toMatchObject({ name: "AbortError" });
});
