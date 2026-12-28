import { createResourceView } from "@tome/spine/client";
import { afterEach, expect, it, vi } from "vitest";

afterEach(() => {
	vi.useRealTimers();
});
it("shares one reader, folds bursts, drops stale responses and detaches on the last unsubscribe", async () => {
	const request = Promise.withResolvers<{ n: number }>();
	const read = vi.fn(async () => ({ n: 2 })).mockReturnValueOnce(request.promise);
	const detach = vi.fn();
	let invalidate = () => {};
	const store = createResourceView(read, {
		subscribe(listener) {
			invalidate = listener;
			listener();
			return detach;
		},
	});
	expect(store.getSnapshot()).toEqual({ status: "loading" });
	const first = vi.fn();
	const a = store.subscribe(first);
	const b = store.subscribe(first);
	expect(read).toHaveBeenCalledTimes(1);
	invalidate();
	invalidate();
	const refreshed = store.refresh();
	a();
	request.resolve({ n: 1 });
	await refreshed;
	expect(read).toHaveBeenCalledTimes(2);
	expect(first).toHaveBeenCalledTimes(1);
	const view = store.getSnapshot();
	expect(view).toMatchObject({ status: "ready", value: { n: 2 } });
	expect(view).toBe(store.getSnapshot());
	expect(view.status === "ready" && Object.isFrozen(view.value)).toBe(true);
	expect(detach).not.toHaveBeenCalled();
	b();
	b();
	expect(detach).toHaveBeenCalledTimes(1);
	expect(store.getSnapshot()).toEqual({ status: "loading" });
	invalidate();
	await store.refresh();
	expect(read).toHaveBeenCalledTimes(2);
});
it("never restores a previous caller's view after disconnect, lockout or resubscription", async () => {
	vi.useFakeTimers();
	const late = Promise.withResolvers<string>();
	const read = vi
		.fn(async () => "new")
		.mockReturnValueOnce(late.promise)
		.mockResolvedValueOnce("current")
		.mockRejectedValueOnce(Error("revoked"));
	const store = createResourceView(read, { pollIntervalMs: 10 });
	const a = store.subscribe(() => {});
	a();
	const b = store.subscribe(() => {});
	await vi.advanceTimersByTimeAsync(0);
	expect(store.getSnapshot()).toMatchObject({ value: "current" });
	late.resolve("stale");
	await vi.advanceTimersByTimeAsync(10);
	expect(store.getSnapshot()).toEqual({ status: "unavailable" });
	await vi.advanceTimersByTimeAsync(10);
	expect(store.getSnapshot()).toEqual({ status: "ready", value: "new" });
	b();
	await vi.advanceTimersByTimeAsync(100);
	expect(read).toHaveBeenCalledTimes(4);
	expect(() => createResourceView(read, { pollIntervalMs: 0 })).toThrow(RangeError);
});

it("keeps its validated polling rate after the caller reuses the options", async () => {
	vi.useFakeTimers();
	const read = vi.fn(async () => 1);
	const options = { pollIntervalMs: 100 };
	const view = createResourceView(read, options);
	options.pollIntervalMs = 1;
	const detach = view.subscribe(() => {});
	try {
		await vi.advanceTimersByTimeAsync(110);
		expect(read).toHaveBeenCalledTimes(2);
	} finally {
		detach();
	}
});

it("drops denied data even when another refresh is already queued", async () => {
	const denied = Promise.withResolvers<string>();
	const retry = Promise.withResolvers<string>();
	const started = Promise.withResolvers<void>();
	const read = vi
		.fn(async () => "private")
		.mockResolvedValueOnce("private")
		.mockReturnValueOnce(denied.promise)
		.mockImplementationOnce(() => {
			started.resolve();
			return retry.promise;
		});
	const view = createResourceView(read);
	const mounted = Promise.withResolvers<void>();
	const stop = view.subscribe(mounted.resolve);
	try {
		await mounted.promise;
		expect(view.getSnapshot()).toMatchObject({ value: "private" });
		const refreshing = view.refresh();
		void view.refresh();
		denied.reject(new Error("Denied"));
		await started.promise;
		expect(view.getSnapshot()).toEqual({ status: "unavailable" });
		retry.resolve("public");
		await refreshing;
		expect(view.getSnapshot()).toEqual({ status: "ready", value: "public" });
	} finally {
		retry.resolve("public");
		stop();
	}
});

it("shares the initial read with a listener mounted synchronously by the transport", async () => {
	const release = vi.fn();
	let unmount: (() => void) | undefined;
	let calls = 0;
	const view = createResourceView(
		async () => {
			if (++calls === 1) unmount = view.subscribe(() => {});
			return calls;
		},
		{ subscribe: () => release },
	);
	const ready = Promise.withResolvers<void>();
	const first = view.subscribe(ready.resolve);
	await ready.promise;
	first();
	unmount?.();
	expect(calls).toBe(1);
	expect(release).toHaveBeenCalledOnce();
	expect(view.getSnapshot()).toEqual({ status: "loading" });
});
