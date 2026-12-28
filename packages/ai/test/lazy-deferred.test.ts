import { expect, test, vi } from "vitest";
import { lazyApi, lazyStream } from "../src/api/shared/lazy.ts";
import { fauxAssistantMessage } from "../src/providers/faux.ts";
import type { DeferredHandle, Model, ProviderStreams } from "../src/types.ts";
import { AssistantMessageEventStream } from "../src/utils/event-stream.ts";
import { normalizeContext } from "../src/utils/transcript.ts";

const model: Model<"faux"> = {
	id: "lazy-deferred",
	name: "Lazy deferred",
	api: "faux",
	provider: "faux",
	baseUrl: "",
	reasoning: false,
	input: ["text"],
	contextWindow: 100,
	maxTokens: 10,
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
};
const handle: DeferredHandle = { api: "faux", provider: "faux", modelId: model.id, id: "saved-response" };
const context = normalizeContext({ messages: [] });
const response = fauxAssistantMessage("Saved answer");
function immediate(): AssistantMessageEventStream {
	const stream = new AssistantMessageEventStream();
	stream.push({ type: "done", reason: "stop", message: response });
	stream.end(response);
	return stream;
}
const ordinary: ProviderStreams = { stream: immediate, streamSimple: immediate };

test("a missing deferred fetch implementation returns a terminal error without calling ordinary streaming", async () => {
	const stream = vi.fn(immediate);
	const api = lazyApi(async () => ({ stream, streamSimple: stream }), { fetchDeferred: true });
	if (!api.fetchDeferred) throw new Error("The advertised fetch operation must exist");
	const result = await api.fetchDeferred(model, handle).result();
	expect(result).toMatchObject({
		stopReason: "error",
		errorMessage: "API does not support deferred responses",
		content: [],
	});
	expect(stream).not.toHaveBeenCalled();
});

test("a missing deferred cancellation implementation rejects without pretending the response was cancelled", async () => {
	const api = lazyApi(async () => ordinary, { cancelDeferred: true });
	if (!api.cancelDeferred) throw new Error("The advertised cancellation operation must exist");
	await expect(api.cancelDeferred(model, handle)).rejects.toThrow("API cannot cancel deferred responses");
});

test("deferred fetch and cancellation retain their saved handle and caller options after loading", async () => {
	const fetchDeferred = vi.fn(immediate);
	const cancelDeferred = vi.fn(async () => {});
	const load = vi.fn(async (): Promise<ProviderStreams> => ({ ...ordinary, fetchDeferred, cancelDeferred }));
	const api = lazyApi(load, { fetchDeferred: true, cancelDeferred: true });
	const options = { signal: new AbortController().signal };
	expect(load).not.toHaveBeenCalled();
	if (!api.fetchDeferred || !api.cancelDeferred) throw new Error("Both deferred operations must exist");
	expect(await api.fetchDeferred(model, handle, options).result()).toBe(response);
	await api.cancelDeferred(model, handle, options);
	expect(fetchDeferred).toHaveBeenCalledExactlyOnceWith(model, handle, options);
	expect(cancelDeferred).toHaveBeenCalledExactlyOnceWith(model, handle, options);
});

test("a completed source notifies its result observer once even if that observer throws", async () => {
	const onResult = vi.fn(() => {
		throw new Error("Result observer refused");
	});
	const stream = lazyStream(model, async () => immediate(), { onResult });
	expect(await stream.result()).toBe(response);
	await new Promise<void>((resolve) => setImmediate(resolve));
	expect(onResult).toHaveBeenCalledExactlyOnceWith(response);
});

test("a non-Error loading rejection becomes an inspectable terminal result", async () => {
	const api = lazyApi(async () => {
		throw "Provider module is unavailable";
	});
	expect(await api.stream(model, context).result()).toMatchObject({
		stopReason: "error",
		errorMessage: "Provider module is unavailable",
		content: [],
	});
});

test("a plain async iterable completes from its terminal event without a result method", async () => {
	const onResult = vi.fn();
	const stream = lazyStream(
		model,
		async () =>
			(async function* () {
				yield { type: "done", reason: "stop", message: response } as const;
			})(),
		{ onResult },
	);
	expect(await stream.result()).toBe(response);
	await new Promise<void>((resolve) => setImmediate(resolve));
	expect(onResult).toHaveBeenCalledExactlyOnceWith(response);
});

test("a synchronous factory failure settles the stream exactly once", async () => {
	const complete = vi.fn();
	const stream = lazyStream(
		model,
		() => {
			throw new Error("unavailable");
		},
		{ onResult: complete },
	);
	const result = await stream.result();
	expect(result).toMatchObject({ stopReason: "error", errorMessage: "unavailable" });
	expect(complete).toHaveBeenCalledExactlyOnceWith(result);
});

test("an unreadable setup error still settles the result and its observer", async () => {
	const onResult = vi.fn();
	const stream = lazyStream(
		model,
		async () => {
			throw Object.create(null);
		},
		{ onResult },
	);
	const result = await Promise.race([stream.result(), new Promise<void>((resolve) => setImmediate(resolve))]);
	expect(result).toMatchObject({ stopReason: "error", errorMessage: "[object Object]" });
	expect(onResult).toHaveBeenCalledExactlyOnceWith(result);
});

test("a source cleanup error cannot replace a terminal event in the request observer", async () => {
	const onEvent = vi.fn(),
		onResult = vi.fn();
	const cleanup = vi.fn(() => {
		throw new Error("source failed after completion");
	});
	const terminal = { type: "done", reason: "stop", message: response } as const;
	const stream = lazyStream(
		model,
		async () =>
			(async function* () {
				try {
					yield terminal;
				} finally {
					cleanup();
				}
			})(),
		{ onEvent, onResult },
	);
	expect(await stream.result()).toBe(response);
	await new Promise<void>((resolve) => setImmediate(resolve));
	expect(cleanup).toHaveBeenCalledOnce();
	expect(onEvent).toHaveBeenCalledExactlyOnceWith(terminal);
	expect(onResult).toHaveBeenCalledExactlyOnceWith(response);
});

test("aborting a pending lazy import settles all requests without dispatching to the late module", async () => {
	const loading = Promise.withResolvers<ProviderStreams>(),
		controller = new AbortController();
	const api = lazyApi(() => loading.promise, { fetchDeferred: true, cancelDeferred: true });
	if (!api.fetchDeferred || !api.cancelDeferred) throw new Error("Both deferred operations must exist");
	const options = { signal: controller.signal },
		stream = vi.fn(immediate),
		cancelDeferred = vi.fn(async () => {});
	const pending = Promise.all([
		api.stream(model, context, options).result(),
		api.streamSimple(model, context, options).result(),
		api.fetchDeferred(model, handle, options).result(),
		api.cancelDeferred(model, handle, options).catch((error) => error),
	]);
	await new Promise<void>((resolve) => setImmediate(resolve));
	const reason = new Error("cancel import");
	controller.abort(reason);
	const outcome = await Promise.race([pending, new Promise<void>((resolve) => setImmediate(resolve))]);
	loading.resolve({ stream, streamSimple: stream, fetchDeferred: stream, cancelDeferred });
	await pending;
	const aborted = { stopReason: "aborted", errorMessage: reason.message };
	expect(outcome).toMatchObject([aborted, aborted, aborted, reason]);
	expect(stream).not.toHaveBeenCalled();
	expect(cancelDeferred).not.toHaveBeenCalled();
});

test("a source ending without any result closes readers and reports the missing result once", async () => {
	const onResult = vi.fn();
	const source = lazyStream(
		model,
		async () => ({ [Symbol.asyncIterator]: () => ({ next: async () => ({ done: true, value: undefined }) }) }),
		{ onResult },
	);
	await expect(source.result()).rejects.toThrow("ended without a result");
	expect(await source[Symbol.asyncIterator]().next()).toEqual({ done: true, value: undefined });
	expect(onResult).toHaveBeenCalledExactlyOnceWith(undefined);
});
test("a cancelled provider blocked mid-stream stops promptly and never forwards its late reply", async () => {
	const stop = new AbortController(),
		onResult = vi.fn(),
		onEvent = vi.fn();
	const blocked = Promise.withResolvers<void>(),
		release = Promise.withResolvers<void>();
	const stream = lazyStream(
		model,
		async () =>
			(async function* () {
				yield { type: "start", partial: fauxAssistantMessage([], { stopReason: "pending" }) } as const;
				blocked.resolve();
				await release.promise;
				yield { type: "done", reason: "stop", message: response } as const;
			})(),
		{ onResult, onEvent },
		stop.signal,
	);
	await blocked.promise;
	stop.abort(new Error("stop here"));
	const result = await Promise.race([stream.result(), new Promise<void>((resolve) => setImmediate(resolve))]);
	release.resolve();
	await new Promise<void>((resolve) => setImmediate(resolve));
	expect(result).toMatchObject({ stopReason: "aborted", errorMessage: "stop here" });
	expect(onResult).toHaveBeenCalledExactlyOnceWith(result);
	expect(onEvent.mock.calls.map(([event]) => event.type)).toEqual(["start", "error"]);
});

test("cancellation closes a parked iterator without waiting on its cleanup and keeps the last visible text", async () => {
	const stop = new AbortController(),
		parked = Promise.withResolvers<void>();
	const partial = fauxAssistantMessage("visible", { stopReason: "pending" });
	const close = vi.fn(() => new Promise<never>(() => {}));
	let first = true;
	const source = lazyStream(
		model,
		async () => ({
			[Symbol.asyncIterator]: () => ({
				async next() {
					if (first) {
						first = false;
						return { done: false as const, value: { type: "start" as const, partial } };
					}
					parked.resolve();
					return new Promise<never>(() => {});
				},
				return: close,
			}),
		}),
		undefined,
		stop.signal,
	);
	await parked.promise;
	stop.abort();
	const result = await Promise.race([source.result(), new Promise<void>((resolve) => setImmediate(resolve))]);
	partial.content.length = 0;
	expect(close).toHaveBeenCalledOnce();
	expect(result).toMatchObject({ stopReason: "aborted", content: [{ type: "text", text: "visible" }] });
});

test.each(["setup", "result"])("cancelling during %s ignores late work and releases the source", async (stage) => {
	const stop = new AbortController(),
		entered = Promise.withResolvers<void>(),
		release = Promise.withResolvers<void>();
	const onResult = vi.fn();
	const close = vi.fn(async () => ({ done: true as const, value: undefined }));
	const read = vi.fn(async () => ({ done: true as const, value: undefined }));
	const stream = lazyStream(
		model,
		async () => {
			if (stage === "setup") {
				entered.resolve();
				await release.promise;
			}
			return {
				[Symbol.asyncIterator]: () => ({ next: read, return: close }),
				async result() {
					entered.resolve();
					await release.promise;
					return response;
				},
			};
		},
		{ onResult },
		stop.signal,
	);
	await entered.promise;
	stop.abort(new Error("cancelled"));
	release.resolve();
	const message = await stream.result();
	await new Promise<void>((resolve) => setImmediate(resolve));
	expect(message).toMatchObject({ stopReason: "aborted", errorMessage: "cancelled" });
	expect(onResult).toHaveBeenCalledExactlyOnceWith(message);
	expect(read).toHaveBeenCalledTimes(stage === "setup" ? 0 : 1);
	expect(close).toHaveBeenCalledTimes(stage === "setup" ? 1 : 0);
});
test("non-transferable fields on a partial message cannot mask a provider failure", async () => {
	const partial = Object.assign(fauxAssistantMessage([], { stopReason: "pending" }), { unsubscribe() {} });
	const stream = lazyStream(model, async () =>
		(async function* () {
			yield { type: "start" as const, partial };
			throw new Error("connection dropped");
		})(),
	);
	expect(await stream.result()).toMatchObject({ stopReason: "error", errorMessage: "connection dropped" });
});
