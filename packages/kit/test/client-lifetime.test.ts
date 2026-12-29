import { setImmediate as nextTurn } from "node:timers/promises";
import { createHeldView, createWatchView, grantedView } from "@tome/kit/client";
import { memoryState } from "@tome/kit/state";
import { NativeWatch } from "@tome/kit/watch";
import { BACKGROUND_CONTEXT, type Context } from "@tome/kit/context";
import { expect, it, vi } from "vitest";

it("shares one held value, clears it on the last unmount, and returns a late handle exactly once", async () => {
	const first = Promise.withResolvers<{ value: string; release(): void }>();
	const signals: AbortSignal[] = [];
	const release = vi.fn();
	const acquire = vi.fn((signal: AbortSignal) => {
		signals.push(signal);
		return first.promise;
	});
	const view = createHeldView(acquire);
	expect(view.getSnapshot()).toEqual({ status: "loading" });
	expect(acquire).not.toHaveBeenCalled();
	const left = view.subscribe(() => {}),
		right = view.subscribe(() => {});
	await nextTurn();
	expect(acquire).toHaveBeenCalledOnce();
	left();
	expect(signals[0]?.aborted).toBe(false);
	right();
	right();
	expect(signals[0]?.aborted).toBe(true);
	first.resolve({ value: "old account", release });
	await nextTurn();
	expect(view.getSnapshot()).toEqual({ status: "loading" });
	expect(release).toHaveBeenCalledOnce();
	const stop = view.subscribe(() => {});
	await vi.waitFor(() => expect(view.getSnapshot()).toEqual({ status: "ready", value: "old account" }));
	stop();
	await nextTurn();
	expect(release).toHaveBeenCalledTimes(2);
});

it("removes a denied projection synchronously and reacquires it without stale data", async () => {
	const grant = memoryState(true);
	const handles: { release: ReturnType<typeof vi.fn>; value: string }[] = [];
	const value = createHeldView(async () => {
		const held = { value: `revision ${handles.length}`, release: vi.fn() };
		handles.push(held);
		return held;
	});
	const guarded = grantedView(grant, value);
	const rendered: unknown[] = [];
	const stop = guarded.subscribe(() => rendered.push(guarded.getSnapshot()));
	await vi.waitFor(() => expect(guarded.getSnapshot()).toEqual({ status: "ready", value: "revision 0" }));
	grant.set(false);
	expect(guarded.getSnapshot()).toEqual({ status: "unavailable" });
	expect(handles[0]?.release).toHaveBeenCalledOnce();
	expect(rendered.at(-1)).toEqual({ status: "unavailable" });
	await guarded.refresh();
	expect(handles).toHaveLength(1);
	grant.set(true);
	expect(guarded.getSnapshot()).toEqual({ status: "loading" });
	await vi.waitFor(() => expect(guarded.getSnapshot()).toEqual({ status: "ready", value: "revision 1" }));
	stop();
	expect(handles[1]?.release).toHaveBeenCalledOnce();
});

it("does not let a late grant result publish after revocation and reports cleanup failures", async () => {
	const grant = memoryState(true);
	const late = Promise.withResolvers<{ value: string; release(): Promise<void> }>();
	const report = vi.fn();
	const view = createHeldView(() => late.promise, { onError: report });
	const protectedView = grantedView(grant, view);
	const stop = protectedView.subscribe(() => {});
	await nextTurn();
	grant.set(false);
	const error = Error("release unavailable");
	const release = vi.fn(async () => {
		throw error;
	});
	late.resolve({ value: "private", release });
	await vi.waitFor(() => expect(report).toHaveBeenCalledWith(error));
	expect(protectedView.getSnapshot()).toEqual({ status: "unavailable" });
	expect(release).toHaveBeenCalledOnce();
	stop();
});

it("turns asynchronous watch values and failures into a live view and stops on unmount", async () => {
	let context: Context = BACKGROUND_CONTEXT;
	const detach = vi.fn(),
		report = vi.fn();
	const watch = new NativeWatch(1, detach, report);
	const source = {
		value: 1,
		async watch(input: Context) {
			context = input;
			return watch;
		},
	};
	const view = createWatchView(source, BACKGROUND_CONTEXT, { onError: report });
	const stop = view.subscribe(() => {});
	await vi.waitFor(() => expect(view.getSnapshot()).toEqual({ status: "ready", value: 1 }));
	watch.advance(2, context);
	await vi.waitFor(() => expect(view.getSnapshot()).toEqual({ status: "ready", value: 2 }));
	const failed = Error("watch unavailable");
	watch.fail(failed, context);
	await vi.waitFor(() => expect(view.getSnapshot()).toEqual({ status: "unavailable" }));
	expect(report).toHaveBeenCalledWith(failed);
	watch.advance(3, context);
	await vi.waitFor(() => expect(view.getSnapshot()).toEqual({ status: "ready", value: 3 }));
	stop();
	expect(context.abortSignal?.aborted).toBe(true);
	expect(await watch.closed).toEqual({ kind: "stopped" });
	expect(detach).toHaveBeenCalledOnce();
});

it("cleans a watch granted after unmount without starting its listener", async () => {
	const pending = Promise.withResolvers<NativeWatch<number>>();
	const watch = new NativeWatch(1, vi.fn(), vi.fn());
	const start = vi.spyOn(watch, "start");
	const view = createWatchView({ value: 1, watch: () => pending.promise });
	const stop = view.subscribe(() => {});
	await nextTurn();
	stop();
	pending.resolve(watch);
	expect(await watch.closed).toEqual({ kind: "stopped" });
	expect(start).not.toHaveBeenCalled();
	expect(view.getSnapshot()).toEqual({ status: "loading" });
});

it("can retry a failed acquisition and forgets a failed permission source", async () => {
	const denied = Error("denied");
	const acquire = vi.fn().mockRejectedValueOnce(denied).mockResolvedValue({ value: 9, release: vi.fn() });
	const report = vi.fn();
	const view = createHeldView(acquire, { onError: report });
	const stop = view.subscribe(() => {});
	await vi.waitFor(() => expect(view.getSnapshot()).toEqual({ status: "unavailable" }));
	expect(report).toHaveBeenCalledWith(denied);
	await view.refresh();
	expect(view.getSnapshot()).toEqual({ status: "ready", value: 9 });
	const protectedView = grantedView(
		{
			getSnapshot() {
				throw denied;
			},
			subscribe: () => () => {},
		},
		view,
	);
	expect(protectedView.getSnapshot()).toEqual({ status: "unavailable" });
	stop();
});

it("pauses reads on a grant notification failure even when the last snapshot still says allowed", async () => {
	let fail: ((error: unknown) => void) | undefined;
	let recover: (() => void) | undefined;
	const grant = {
		getSnapshot: () => true,
		subscribe(listener: () => void, onError?: (error: unknown) => void) {
			fail = onError;
			recover = listener;
			return () => {
				fail = undefined;
				recover = undefined;
			};
		},
	};
	const release = vi.fn();
	const held = createHeldView(() => ({ value: "private", release }));
	const guarded = grantedView(grant, held);
	const stop = guarded.subscribe(() => {});
	await nextTurn();
	expect(guarded.getSnapshot()).toEqual({ status: "ready", value: "private" });
	recover?.();
	await nextTurn();
	expect(release).not.toHaveBeenCalled();
	fail?.(new Error("network unavailable"));
	expect(guarded.getSnapshot()).toEqual({ status: "unavailable" });
	expect(release).toHaveBeenCalledOnce();
	recover?.();
	await nextTurn();
	expect(guarded.getSnapshot()).toEqual({ status: "ready", value: "private" });
	stop();
	expect(fail).toBeUndefined();
});
it("keeps a single lease when a listener resubscribes during refresh", async () => {
	const signals: AbortSignal[] = [];
	const acquire = vi.fn((signal: AbortSignal) => {
		signals.push(signal);
		return { value: signals.length, release: vi.fn() };
	});
	const view = createHeldView(acquire);
	let stop = view.subscribe(() => {
		if (view.getSnapshot().status === "loading") {
			stop();
			stop = view.subscribe(() => {});
		}
	});
	await nextTurn();
	await view.refresh();
	await nextTurn();
	expect(acquire).toHaveBeenCalledTimes(2);
	stop();
	expect(signals.every((s) => s.aborted)).toBe(true);
});

it("never publishes the initial value of a watch that ended before it could start", async () => {
	const watch = new NativeWatch("retired", vi.fn(), vi.fn());
	const failure = new Error("retired watch");
	watch.end({ kind: "failed", error: failure });
	const onError = vi.fn();
	const view = createWatchView({ value: "retired", watch: async () => watch }, BACKGROUND_CONTEXT, { onError });
	const statuses: string[] = [];
	const stop = view.subscribe(() => statuses.push(view.getSnapshot().status));
	await nextTurn();
	stop();
	expect(statuses).toEqual(["unavailable"]);
	expect(onError).toHaveBeenCalledWith(failure);
});

it("clears a mounted watch and reports why its stream ended", async () => {
	const onError = vi.fn();
	const watch = new NativeWatch(1, vi.fn(), vi.fn());
	const view = createWatchView({ value: 1, watch: async () => watch }, BACKGROUND_CONTEXT, { onError });
	const stop = view.subscribe(() => {});
	await nextTurn();
	expect(view.getSnapshot()).toEqual({ status: "ready", value: 1 });
	const error = new Error("source closed");
	watch.end({ kind: "failed", error });
	await nextTurn();
	expect(view.getSnapshot()).toEqual({ status: "unavailable" });
	expect(onError).toHaveBeenCalledExactlyOnceWith(error);
	stop();
});

it("can retry a failed protected subscription and releases the retry if access changes while opening", () => {
	const permission = memoryState(true);
	const release = vi.fn();
	const stale = vi.fn();
	let first = true;
	const view = grantedView(permission, {
		getSnapshot: () => ({ status: "ready", value: "Private" }),
		subscribe() {
			if (first) {
				first = false;
				throw new Error("offline");
			}
			permission.set(false);
			return release;
		},
		refresh: async () => {},
	});
	expect(() => view.subscribe(stale)).toThrow("offline");
	const stop = view.subscribe(() => {});
	expect(view.getSnapshot()).toEqual({ status: "unavailable" });
	expect(stale).not.toHaveBeenCalled();
	expect(release).toHaveBeenCalledOnce();
	stop();
	expect(release).toHaveBeenCalledOnce();
});

it("returns a granted handle if reading its initial value fails", async () => {
	const release = vi.fn();
	const failure = new Error("expired");
	const view = createHeldView(() => ({
		get value(): string {
			throw failure;
		},
		release,
	}));
	const stop = view.subscribe(() => {});
	await nextTurn();
	expect(view.getSnapshot()).toEqual({ status: "unavailable" });
	stop();
	expect(release).toHaveBeenCalledOnce();
});

it("shares a granted view and refreshes only while authorized and in use", async () => {
	const grant = memoryState(true);
	const release = vi.fn();
	const acquire = vi.fn(() => ({ value: "report", release }));
	const view = grantedView(grant, createHeldView(acquire));
	await view.refresh();
	expect(acquire).not.toHaveBeenCalled();
	const left = view.subscribe(() => {});
	const right = view.subscribe(() => {});
	await nextTurn();
	expect(acquire).toHaveBeenCalledOnce();
	left();
	expect(release).not.toHaveBeenCalled();
	await view.refresh();
	expect(acquire).toHaveBeenCalledTimes(2);
	grant.set(false);
	expect(release).toHaveBeenCalledTimes(2);
	await view.refresh();
	expect(acquire).toHaveBeenCalledTimes(2);
	right();
});

it("ignores an acquisition error after unmount even when mounting again right away", async () => {
	const pending = Promise.withResolvers<never>();
	const onError = vi.fn();
	let first = true;
	const view = createHeldView(
		() => {
			if (!first) return { value: "new", release: vi.fn() };
			first = false;
			return pending.promise;
		},
		{ onError },
	);
	const stop = view.subscribe(() => {});
	await nextTurn();
	stop();
	const off = view.subscribe(() => {});
	pending.reject(new Error("old"));
	await nextTurn();
	expect(view.getSnapshot()).toEqual({ status: "ready", value: "new" });
	expect(onError).not.toHaveBeenCalled();
	off();
});

it("keeps a synchronous first delivery instead of overwriting it with the initial value", async () => {
	const closed = Promise.withResolvers<{ kind: "stopped" }>();
	const watch = createWatchView<string>({
		value: "earlier",
		async watch() {
			return {
				value: "earlier",
				closed: closed.promise,
				start(listener) {
					void listener({ kind: "value", value: "current" }, BACKGROUND_CONTEXT);
				},
				async stop() {
					closed.resolve({ kind: "stopped" });
					return await closed.promise;
				},
			};
		},
	});
	const snapshots: unknown[] = [];
	const stop = watch.subscribe(() => snapshots.push(watch.getSnapshot()));
	await nextTurn();
	expect(snapshots).toEqual([{ status: "ready", value: "current" }]);
	stop();
	await closed.promise;
});
