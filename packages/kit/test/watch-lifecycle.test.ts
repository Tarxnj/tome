import { getEventListeners } from "node:events";
import { expect, test, vi } from "vitest";
import {
	BACKGROUND_CONTEXT as context,
	createContextKey,
	withContextValue,
	withAbortSignal,
} from "../src/context/index.ts";
import { NativeWatch, type NativeWatchCall } from "../src/state/watch.ts";

test("watch admission and termination reject reuse and detach cancellation once", async () => {
	const controller = new AbortController();
	let detached = 0;
	const watch = new NativeWatch(
		0,
		() => detached++,
		() => {},
	);
	watch.observeAbort(controller.signal);
	expect(getEventListeners(controller.signal, "abort")).toHaveLength(1);
	expect(() => watch.observeAbort(controller.signal)).toThrow("already installed");
	watch.start(async () => {});
	expect(() => watch.start(async () => {})).toThrow("already started");
	watch.advance(1, context);
	expect(await watch.stop()).toEqual({ kind: "stopped" });
	watch.advance(2, context);
	watch.endAfterDelivery();
	controller.abort();
	expect(await watch.closed).toEqual({ kind: "stopped" });
	expect(watch.value).toBe(0);
	expect(detached).toBe(1);
	expect(getEventListeners(controller.signal, "abort")).toEqual([]);
	const stopped = new NativeWatch(
		0,
		() => {},
		() => {},
	);
	await stopped.stop();
	expect(() => stopped.start(async () => {})).toThrow("stopped");
});

test("listener rejection ends the watch and reports the original cause", async () => {
	const reports: unknown[] = [];
	let detached = 0;
	const watch = new NativeWatch(
		0,
		() => detached++,
		(error) => reports.push(error),
	);
	const failure = new Error("listener failed");
	watch.start(async () => {
		throw failure;
	});
	watch.advance(1, context);
	expect(await watch.closed).toMatchObject({ kind: "listener_error", error: { message: "listener failed" } });
	expect(reports).toEqual([failure]);
	expect(detached).toBe(1);
	expect(watch.value).toBe(1);
});

test("native watches serialize updates, coalesce overflow with replacement, and deliver failures", async () => {
	const release = Promise.withResolvers<void>();
	const seen: NativeWatchCall<number>[] = [];
	let latest = 0;
	const watch = new NativeWatch(
		0,
		() => {},
		() => {},
		() => latest,
	);
	watch.start(async (call, callContext) => {
		seen.push(call);
		expect(callContext.abortSignal).toBeUndefined();
		if (call.kind === "value" && call.value === 1) await release.promise;
	});
	const controller = new AbortController();
	watch.advance(1, withAbortSignal(controller.signal, context));
	await new Promise((resolve) => setTimeout(resolve, 0));
	for (let i = 2; i <= 250; i++) {
		latest = i;
		watch.advance(i, context);
	}
	release.resolve();
	watch.endAfterDelivery();
	expect(await watch.closed).toEqual({ kind: "ended" });
	expect(seen[0]).toEqual({ kind: "value", value: 1 });
	expect(seen.at(-1)).toEqual({ kind: "value", value: 250 });
	expect(seen.length).toBeLessThan(120);
});

test("a source failure supersedes queued values and finishes delivery before detaching", async () => {
	const events: NativeWatchCall<number>[] = [];
	const watch = new NativeWatch(
		0,
		() => {},
		() => {},
	);
	const error = new Error("Source unavailable");
	watch.advance(1, context);
	watch.fail(error, context);
	watch.start(async (event) => {
		events.push(event);
	});
	watch.endAfterDelivery();
	watch.fail(new Error("Late failure"), context);
	expect(await watch.closed).toEqual({ kind: "ended" });
	expect(events).toEqual([{ kind: "failed", error }]);
	expect(watch.value).toBe(0);
});

test("normalizes non-Error listener rejections without losing the original value", async () => {
	const revoked = Proxy.revocable({}, {});
	revoked.revoke();
	const failures: [unknown, string][] = [
		["Disconnected", "Disconnected"],
		[Object.create(null), "[object Object]"],
		[revoked.proxy, "Unknown error."],
	];
	for (const [reason, message] of failures) {
		const reported: unknown[] = [];
		const watch = new NativeWatch(
			0,
			() => {},
			(error) => reported.push(error),
		);
		watch.start(() => Promise.reject(reason));
		watch.advance(1, context);
		expect(await watch.closed).toMatchObject({
			kind: "listener_error",
			error: { message },
		});
		expect(reported[0]).toBe(reason);
	}
});

test("closing a watch with no listener never waits for its queued update to drain", async () => {
	const detach = vi.fn();
	const watch = new NativeWatch(0, detach, () => {});
	watch.advance(1, context);
	watch.endAfterDelivery();
	try {
		expect(await Promise.race([watch.closed, Promise.resolve("open")])).toEqual({ kind: "ended" });
		expect(detach).toHaveBeenCalledOnce();
	} finally {
		await watch.stop();
	}
});

test("delivers undefined with the correct context after an undelivered failure", async () => {
	const watch = new NativeWatch<number | undefined>(
		0,
		() => {},
		() => {},
	);
	watch.fail(new Error("disconnected"), context);
	watch.advance(undefined, context);
	const deliveries: unknown[] = [];
	watch.start(async (call, ctx) => {
		deliveries.push([call, ctx]);
	});
	watch.endAfterDelivery();
	await watch.closed;
	expect(deliveries).toEqual([[{ kind: "value", value: undefined }, context]]);
	expect(watch.value).toBeUndefined();
});

test("keeps values and their originating contexts paired across queue compaction", async () => {
	const watch = new NativeWatch(
		-1,
		() => {},
		() => {},
	);
	const seen: number[] = [];
	const sequence = createContextKey<number>("sequence");
	const sources = Array.from({ length: 250 }, (_, i) => withContextValue(sequence, i, context));
	function add(i: number) {
		const source = sources[i];
		if (source) watch.advance(i, source);
	}
	watch.start(async (call, ctx) => {
		if (call.kind !== "value") throw call.error;
		expect(ctx.value(sequence)).toBe(call.value);
		seen.push(call.value);
		add(call.value + 50);
		if (call.value === 249) watch.endAfterDelivery();
	});
	for (let i = 0; i < 50; i++) add(i);
	expect(await watch.closed).toEqual({ kind: "ended" });
	expect(seen).toEqual(sources.map((_, i) => i));
});

test("ignores a late listener rejection and an abort registration after stop", async () => {
	const detach = vi.fn(),
		report = vi.fn(),
		source = new AbortController();
	const watch = new NativeWatch(0, detach, report);
	const gate = Promise.withResolvers<void>(),
		started = Promise.withResolvers<void>();
	watch.start(async () => {
		started.resolve();
		await gate.promise;
	});
	watch.advance(1, context);
	await started.promise;
	expect(await watch.stop()).toEqual({ kind: "stopped" });
	watch.observeAbort(source.signal);
	expect(getEventListeners(source.signal, "abort")).toEqual([]);
	gate.reject(Error("listener already stopped"));
	await new Promise<void>((resolve) => setImmediate(resolve));
	expect(report).not.toHaveBeenCalled();
	expect(detach).toHaveBeenCalledOnce();
});

test("a finite source can hold its final updates until the listener is ready", async () => {
	const detach = vi.fn();
	const watch = new NativeWatch(0, detach, () => {});
	const events: NativeWatchCall<number>[] = [];
	watch.advance(1, context);
	watch.advance(2, context);
	watch.endAfterDelivery({ waitForStart: true });
	watch.advance(3, context);
	watch.fail(new Error("Too late"), context);
	await Promise.resolve();
	expect(detach).not.toHaveBeenCalled();
	watch.start(async (event) => {
		events.push(event);
	});
	expect(events).toEqual([]);
	expect(await watch.closed).toEqual({ kind: "ended" });
	expect(events).toEqual([
		{ kind: "value", value: 1 },
		{ kind: "value", value: 2 },
	]);
	expect(watch.value).toBe(2);
	expect(detach).toHaveBeenCalledOnce();
});

test("holding a final update never delays cancellation or an empty source", async () => {
	for (const mode of ["stop", "abort", "empty"] as const) {
		const detach = vi.fn();
		const watch = new NativeWatch(0, detach, () => {});
		const controller = new AbortController();
		watch.observeAbort(controller.signal);
		if (mode !== "empty") watch.fail(new Error("Interrupted"), context);
		watch.endAfterDelivery({ waitForStart: true });
		if (mode === "stop") await watch.stop();
		if (mode === "abort") controller.abort();
		expect(await watch.closed).toEqual({
			kind: mode === "stop" ? "stopped" : mode === "abort" ? "aborted" : "ended",
		});
		expect(detach).toHaveBeenCalledOnce();
		expect(getEventListeners(controller.signal, "abort")).toHaveLength(0);
	}
});
