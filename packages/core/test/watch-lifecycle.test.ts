import { getEventListeners } from "node:events";
import { expect, test } from "vitest";
import { BACKGROUND_CONTEXT as context, withAbortSignal } from "../src/context/index.ts";
import { NativeWatch, type NativeWatchCall } from "../src/watch.ts";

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
	for (const reason of ["Disconnected", Object.create(null) as object]) {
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
			error: { message: typeof reason === "string" ? reason : "[object Object]" },
		});
		expect(reported[0]).toBe(reason);
	}
});
