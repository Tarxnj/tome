import { it, expect, vi } from "vitest";
import { createSnapshotView } from "@tome/kit/client";

it("releases a partially acquired snapshot subscription and allows a clean retry", async () => {
	const stopSource = vi.fn();
	const stopExtra = vi.fn();
	const read = vi.fn(async () => ({ cursor: { source: "session", revision: 1 }, value: "ready", retainedFrom: 0 }));
	let fail = true;
	const view = createSnapshotView(
		{ read, subscribe: () => stopSource },
		{
			subscribe() {
				if (fail) throw new Error("Cannot listen");
				return stopExtra;
			},
		},
	);
	const stale = vi.fn();
	expect(() => view.subscribe(stale)).toThrow("Cannot listen");
	expect(stopSource).toHaveBeenCalledOnce();
	expect(read).not.toHaveBeenCalled();
	fail = false;
	const live = vi.fn();
	const stop = view.subscribe(live);
	try {
		await view.refresh();
		expect(view.getSnapshot()).toEqual({ status: "ready", value: "ready" });
		expect(stale).not.toHaveBeenCalled();
		expect(live).toHaveBeenCalledOnce();
	} finally {
		stop();
	}
	expect(stopSource).toHaveBeenCalledTimes(2);
	expect(stopExtra).toHaveBeenCalledOnce();
});

it("polls the position only, but forces an authorized read when refreshing, remounting or invalidating credentials", async () => {
	vi.useFakeTimers();
	let revision = 1;
	let value = "permitted";
	let refresh: (() => void) | undefined;
	const position = vi.fn(async () => ({ cursor: { source: "private", revision }, retainedFrom: 0 }));
	const read = vi.fn(async () => {
		if (!value) throw new Error("permission changed");
		return { ...(await position()), value };
	});
	const view = createSnapshotView(
		{ position, read },
		{
			subscribe(fn) {
				refresh = fn;
				return () => {
					refresh = undefined;
				};
			},
		},
	);
	const count = vi.fn();
	const off = view.subscribe(count);
	try {
		await vi.advanceTimersByTimeAsync(810);
		expect(read).toHaveBeenCalledTimes(1);
		expect(position).toHaveBeenCalledTimes(5);
		expect(count).toHaveBeenCalledTimes(1);
		revision++;
		value = "second";
		await vi.advanceTimersByTimeAsync(230);
		expect(read).toHaveBeenCalledTimes(2);
		expect(view.getSnapshot()).toMatchObject({ value: "second" });
		value = "requested";
		await view.refresh();
		expect(view.getSnapshot()).toMatchObject({ value: "requested" });
		value = "";
		refresh?.();
		await vi.advanceTimersByTimeAsync(0);
		expect(view.getSnapshot()).toEqual({ status: "unavailable" });
		value = "back";
		await vi.advanceTimersByTimeAsync(220);
		expect(view.getSnapshot()).toMatchObject({ value: "back" });
		off();
		expect(refresh).toBeUndefined();
		expect(vi.getTimerCount()).toBe(0);
		value = "remount";
		const again = view.subscribe(count);
		await vi.advanceTimersByTimeAsync(0);
		expect(view.getSnapshot()).toMatchObject({ value: "remount" });
		again();
	} finally {
		off();
		vi.useRealTimers();
	}
});

it("can mount a committed snapshot with just the source and release it on last detach", async () => {
	const release = vi.fn();
	const view = createSnapshotView({
		async read() {
			return { cursor: { source: "activity", revision: 2 }, value: "ready", retainedFrom: 0 };
		},
		subscribe: () => release,
	});
	const unmount = view.subscribe(() => {});
	await view.refresh();
	expect(view.getSnapshot()).toEqual({ status: "ready", value: "ready" });
	unmount();
	expect(release).toHaveBeenCalledOnce();
});
