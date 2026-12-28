import { getEventListeners } from "node:events";
import { expect, test, vi } from "vitest";
import { sleep } from "../src/utils/sleep.ts";

test("finishing a delay removes its abort listener", async () => {
	const controller = new AbortController();
	await sleep(1, controller.signal);
	expect(getEventListeners(controller.signal, "abort")).toEqual([]);
	controller.abort(new Error("The completed delay is no longer listening"));
});

test("cancelling a pending delay preserves its reason and releases the listener", async () => {
	const controller = new AbortController(),
		reason = new Error("Retry cancelled");
	const pending = sleep(60000, controller.signal);
	const rejected = expect(pending).rejects.toBe(reason);
	controller.abort(reason);
	await rejected;
	expect(getEventListeners(controller.signal, "abort")).toEqual([]);
});

test("an already cancelled delay rejects immediately without adding a listener", async () => {
	const signal = AbortSignal.abort("Caller stopped");
	await expect(sleep(60000, signal)).rejects.toBe("Caller stopped");
	expect(getEventListeners(signal, "abort")).toEqual([]);
});

test("a long delay remains cancellable after its first timer chunk", async () => {
	vi.useFakeTimers();
	try {
		const controller = new AbortController(),
			reason = new Error("Long retry cancelled");
		const pending = sleep(2_147_483_657, controller.signal);
		void pending.catch(() => {});
		await vi.advanceTimersByTimeAsync(2_147_483_647);
		expect(vi.getTimerCount()).toBe(1);
		controller.abort(reason);
		await expect(pending).rejects.toBe(reason);
		expect(getEventListeners(controller.signal, "abort")).toEqual([]);
		expect(vi.getTimerCount()).toBe(0);
	} finally {
		vi.useRealTimers();
	}
});

test.each([NaN, Infinity, -Infinity])("an invalid delay %s cannot schedule a timer", async (ms) => {
	vi.useFakeTimers();
	try {
		const controller = new AbortController();
		const pending = sleep(ms, controller.signal);
		void pending.catch(() => {});
		expect(vi.getTimerCount()).toBe(0);
		await expect(pending).rejects.toThrow("Delay must be finite");
		expect(getEventListeners(controller.signal, "abort")).toEqual([]);
		expect(vi.getTimerCount()).toBe(0);
	} finally {
		vi.useRealTimers();
	}
});

test("an elapsed finite delay still completes on the next timer tick", async () => {
	vi.useFakeTimers();
	try {
		const controller = new AbortController();
		const pending = sleep(-1, controller.signal);
		void pending.catch(() => {});
		expect(vi.getTimerCount()).toBe(1);
		await vi.advanceTimersByTimeAsync(1);
		await expect(pending).resolves.toBeUndefined();
		expect(getEventListeners(controller.signal, "abort")).toEqual([]);
	} finally {
		vi.useRealTimers();
	}
});

test("a delay releases its timer if the signal cannot register a listener", async () => {
	vi.useFakeTimers();
	const controller = new AbortController(),
		reason = new Error("Listener registration failed");
	const listener = vi.spyOn(controller.signal, "addEventListener").mockImplementation(() => {
		throw reason;
	});
	try {
		await expect(sleep(2_147_483_657, controller.signal)).rejects.toBe(reason);
		expect(getEventListeners(controller.signal, "abort")).toEqual([]);
		expect(vi.getTimerCount()).toBe(0);
	} finally {
		listener.mockRestore();
		vi.useRealTimers();
	}
});
