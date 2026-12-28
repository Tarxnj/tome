import { createModels, registerSessionResourceCleanup } from "@tome/ai";
import { describe, expect, it, vi } from "vitest";
import { createActivityHost } from "../src/activities/index.ts";
import {
	conversationId,
	ConversationTranscript,
	defineState,
	errorMessage,
	createRegistry,
	createRuntime,
	InProcessEngine,
	MemoryConversationStore,
} from "../src/index.ts";
import { LiveStreamHub } from "../src/stream/index.ts";

describe("runtime resource cleanup", () => {
	it("attempts cleanup for every provider session even if one cleanup callback throws", async () => {
		const store = new MemoryConversationStore();
		const stream = new LiveStreamHub();
		const host = createActivityHost({ store, stream, registry: createRegistry(), models: createModels });
		const first = await store.createConversation();
		const second = await store.createConversation();
		const ids = [await host.ensureProviderSessionId(first.id), await host.ensureProviderSessionId(second.id)];
		const cleaned: (string | undefined)[] = [];
		const unregister = registerSessionResourceCleanup((id) => {
			cleaned.push(id);
			throw new Error("provider cleanup failed");
		});
		try {
			await expect(host.close()).resolves.toBeUndefined();
			expect(cleaned).toEqual(ids);
		} finally {
			unregister();
			await host.close();
			stream.close();
			await store.close();
		}
	});

	it("shares shutdown with a stream that closes its runtime during detach", async () => {
		const stream = new LiveStreamHub();
		const subscribe = stream.subscribeAll.bind(stream);
		const store = new MemoryConversationStore();
		const stop = vi.spyOn(store, "close");
		let reentered: Promise<void> | undefined;
		let detached = 0;
		vi.spyOn(stream, "subscribeAll").mockImplementation((receive) => {
			const detach = subscribe(receive);
			return () => {
				detach();
				if (++detached === 1) reentered = runtime.close();
			};
		});
		const runtime = createRuntime({ models: createModels(), stream, store, ownsStore: true });
		const closing = runtime.close();
		await Promise.all([closing, reentered]);
		expect(detached).toBe(1);
		expect(reentered).toBe(closing);
		expect(stop).toHaveBeenCalledOnce();
	});

	it("reports independent engine and store failures once across simultaneous shutdown requests", async () => {
		const engine = new InProcessEngine();
		const store = new MemoryConversationStore();
		const runtime = createRuntime({ models: createModels(), engine, store, ownsEngine: true, ownsStore: true });
		const engineFailure = new Error("failed to stop worker");
		const storeFailure = new Error("failed to close database");
		const stopEngine = engine.close.bind(engine);
		const stopStore = store.close.bind(store);
		const engineClosed = vi.spyOn(engine, "close").mockImplementation(async () => {
			await stopEngine();
			throw engineFailure;
		});
		const storeClosed = vi.spyOn(store, "close").mockImplementation(async () => {
			await stopStore();
			throw storeFailure;
		});
		const closing = runtime.close();
		expect(runtime.close()).toBe(closing);
		await expect(closing).rejects.toMatchObject({ name: "AggregateError", errors: [engineFailure, storeFailure] });
		expect(engineClosed).toHaveBeenCalledOnce();
		expect(storeClosed).toHaveBeenCalledOnce();
	});

	it("closes the stream and owned store when an owned engine fails during shutdown", async () => {
		class FailingEngine extends InProcessEngine {
			override async close() {
				await super.close();
				throw new Error("engine shutdown failed");
			}
		}
		const engine = new FailingEngine();
		const store = new MemoryConversationStore();
		const stream = new LiveStreamHub();
		const closeStore = vi.spyOn(store, "close");
		const closeStream = vi.spyOn(stream, "close");
		const runtime = createRuntime({
			models: createModels(),
			engine,
			store,
			stream,
			ownsEngine: true,
			ownsStore: true,
		});
		await expect(runtime.close()).rejects.toThrow("engine shutdown failed");
		expect(closeStream).toHaveBeenCalledOnce();
		expect(closeStore).toHaveBeenCalledOnce();
		await expect(runtime.close()).rejects.toThrow("engine shutdown failed");
		expect(closeStore).toHaveBeenCalledOnce();
	});
});

it("delivers progress to the correct chat and detaches a broken watch without interrupting the others", async () => {
	const onError = vi.fn();
	const stream = new LiveStreamHub({ onError });
	const id = conversationId(4);
	const watch = stream.watch(id);
	const listener = vi.fn();
	const fail = new Error("renderer closed");
	watch.start(async () => {
		throw fail;
	});
	stream.subscribe(id, listener);
	stream.publish({ type: "run_start", conversationId: conversationId(5), runId: "other" });
	const event = { type: "run_start", conversationId: id, runId: "first" } as const;
	stream.publish(event);
	await expect(watch.closed).resolves.toMatchObject({ kind: "listener_error" });
	stream.publish({ ...event, runId: "second" });
	expect(onError).toHaveBeenCalledExactlyOnceWith(fail);
	expect(listener).toHaveBeenCalledTimes(2);
	expect(watch.value).toEqual(event);
	stream.close();
	const late = vi.fn();
	const detach = stream.subscribe(id, late);
	const detachAll = stream.subscribeAll(late);
	stream.publish(event);
	detach();
	detachAll();
	expect(late).not.toHaveBeenCalled();
});

it("rejects invalid state names and page sizes before reading the transcript", () => {
	const load = vi.fn();
	expect(() => defineState({ namespace: "   ", initial: () => 0 })).toThrow(/non-empty/);
	for (const pageSize of [0, 0.5, Infinity, NaN])
		expect(() => new ConversationTranscript(load, { pageSize })).toThrow(/Page size/);
	expect(load).not.toHaveBeenCalled();
});

it("reports thrown values even when they cannot be serialized or coerced to text", () => {
	const cycle: Record<string, unknown> = {};
	cycle.self = cycle;
	expect(errorMessage(cycle)).toBe("[object Object]");
	const opaque = {
		toJSON() {
			throw new Error("broken serialization");
		},
		toString() {
			throw new Error("missing text");
		},
	};
	expect(errorMessage(opaque)).toBe("Unknown error");
	const error = new Error();
	Object.defineProperty(error, "message", {
		get() {
			throw new Error("bad getter");
		},
	});
	expect(errorMessage(error)).toBe("Unknown error");
});

it("drains already published events on close and releases idle stream watches", async () => {
	const hub = new LiveStreamHub();
	const id = conversationId(1);
	const active = hub.watch(id);
	const idle = hub.watch(id);
	const receive = vi.fn(async () => {});
	active.start(receive);
	const event = { type: "run_start", conversationId: id, runId: "accepted" } as const;
	hub.publish(event);
	hub.close();
	hub.publish({ ...event, runId: "late" });
	for (const watch of [idle, active]) await expect(watch.closed).resolves.toEqual({ kind: "ended" });
	expect(receive).toHaveBeenCalledExactlyOnceWith({ kind: "value", value: event }, expect.anything());
});
