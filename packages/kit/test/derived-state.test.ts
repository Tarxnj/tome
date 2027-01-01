import { expect, it, vi } from "vitest";
import { memoryState, derived, type ReadableState } from "@tome/kit/state";
import { defineObject, provideObject, ObjectHost, openObject } from "@tome/kit/objects";
import { Type } from "typebox";

it("can publish a distinct equal input once without rendering twice for the same immutable snapshot", () => {
	const row = { id: 1 };
	const state = memoryState(row, { compare: "identity" });
	const notify = vi.fn();
	const off = state.subscribe(notify);
	state.set(row);
	const replacement = { ...row };
	state.set(replacement);
	state.set(replacement);
	state.set(state.getSnapshot());
	expect(notify).toHaveBeenCalledOnce();
	expect(Object.isFrozen(state.getSnapshot())).toBe(true);
	replacement.id = 2;
	expect(state.getSnapshot().id).toBe(1);
	off();
});

it("shares a computed snapshot and follows conditional dependencies only while observed", () => {
	const choose = memoryState(true),
		first = memoryState({ id: 1 }),
		second = memoryState({ id: 2 });
	const calculate = vi.fn((value: { id: number }) => ({ text: String(value.id) }));
	const selected = derived((read) => calculate(read(read(choose) ? first : second)));
	expect(selected.getSnapshot()).toEqual({ text: "1" });
	expect(selected.getSnapshot()).toBe(selected.getSnapshot());
	const unselected = vi.spyOn(second, "subscribe");
	const update = vi.fn();
	const off = selected.subscribe(update);
	expect(unselected).not.toHaveBeenCalled();
	second.set({ id: 5 });
	first.set({ id: 1 });
	expect(update).not.toHaveBeenCalled();
	choose.set(false);
	expect(update).toHaveBeenCalledOnce();
	expect(unselected).toHaveBeenCalledOnce();
	expect(selected.getSnapshot()).toEqual({ text: "5" });
	first.set({ id: 4 });
	expect(update).toHaveBeenCalledOnce();
	off();
	off();
	second.set({ id: 7 });
	expect(calculate).toHaveBeenCalledTimes(2);
	expect(selected.getSnapshot()).toEqual({ text: "7" });
	expect(Object.isFrozen(second.getSnapshot())).toBe(true);
});

it("counts a connection only once across repeated handles and clears presence on release", async () => {
	const type = defineObject({ name: "page", version: 1, key: Type.String(), view: Type.Boolean(), methods: {} });
	const host = new ObjectHost([
		provideObject<typeof type, { user: string; secret: string }>(type, {
			allow: ({ principal }) => principal.user !== "denied",
			open: () => ({ read: () => true, methods: {} }),
		}),
	]);
	const people = host.presence(type, "board", (caller) => caller.user);
	const count = derived((read) => read(people).length);
	const names = () => people.getSnapshot().map((p) => p.value);
	const notified = vi.fn();
	const off = count.subscribe(notified);
	const alice = host.connect({ user: "A", secret: "hidden" });
	const bob = host.connect({ user: "B", secret: "hidden" });
	const rejected = host.connect({ user: "denied", secret: "hidden" });
	try {
		await expect(openObject(rejected, type, "board")).rejects.toThrow();
		await openObject(bob, type, "different");
		expect(names()).toEqual([]);
		const one = await openObject(alice, type, "board");
		const two = await openObject(alice, type, "board");
		expect(notified).toHaveBeenCalledOnce();
		const initial = people.getSnapshot();
		expect(JSON.stringify(initial)).not.toContain("hidden");
		expect(names()).toEqual(["A"]);
		await one.release();
		expect(people.getSnapshot()).toBe(initial);
		await openObject(bob, type, "board");
		expect(count.getSnapshot()).toBe(2);
		await two.release();
		expect(names()).toEqual(["B"]);
		bob.close();
		expect(names()).toEqual([]);
		expect(notified).toHaveBeenCalledTimes(4);
	} finally {
		off();
		await host.close();
	}
});

it("notifies all observers even if an earlier reader warmed a nested cache", () => {
	const base = memoryState(1);
	const double = derived((read) => 2 * read(base));
	const projected = derived((read) => read(double) + 1);
	const update = vi.fn();
	const early = base.subscribe(() => projected.getSnapshot());
	const stop = projected.subscribe(update);
	base.set(2);
	expect(projected.getSnapshot()).toBe(5);
	expect(update).toHaveBeenCalledOnce();
	stop();
	early();
});
it("cleans up a partial subscription on failure and retries a source on the next mount", () => {
	const first = memoryState(1);
	const second = memoryState(2);
	const subscribe = vi.spyOn(second, "subscribe").mockImplementationOnce(() => {
		throw Error("cannot start");
	});
	const failed = vi.fn(),
		ready = vi.fn();
	const value = derived((read) => read(first) + read(second));
	expect(() => value.subscribe(failed)).toThrow("cannot start");
	const stop = value.subscribe(ready);
	expect(subscribe).toHaveBeenCalledTimes(2);
	first.set(4);
	expect(ready).toHaveBeenCalledOnce();
	expect(failed).not.toHaveBeenCalled();
	stop();
});
it("tracks a synchronous initial update without installing duplicate listeners", () => {
	let current = 1;
	const stop = vi.fn(),
		subscribe = vi.fn((notify: () => void) => {
			current = 2;
			notify();
			return stop;
		});
	const source = { getSnapshot: () => current, subscribe };
	const result = derived((read) => read(source));
	const off = result.subscribe(() => {});
	expect(result.getSnapshot()).toBe(2);
	expect(subscribe).toHaveBeenCalledOnce();
	off();
	expect(stop).toHaveBeenCalledOnce();
});

it("copies deep immutable snapshots in one traversal, preserving aliases and optional fields", () => {
	const original = { known: true, missing: undefined };
	const deep: unknown[] = JSON.parse(`${"[".repeat(12000)}0${"]".repeat(12000)}`);
	const store = memoryState({ first: original, second: original, deep });
	const snapshot = store.getSnapshot();
	expect(snapshot.first).toBe(snapshot.second);
	expect(snapshot.first).not.toBe(original);
	expect(Object.hasOwn(snapshot.first, "missing")).toBe(true);
	expect(Object.isFrozen(snapshot.first)).toBe(true);
	expect(Object.isFrozen(snapshot.deep[0])).toBe(true);
	expect(Object.isFrozen(original)).toBe(false);
});
it("reports circular computations and recovers when the branch is corrected", () => {
	let self = true;
	const source: ReadableState<number> = derived((read): number => (self ? read(source) : 1));
	expect(() => source.getSnapshot()).toThrow(/Circular/);
	self = false;
	expect(source.getSnapshot()).toBe(1);
});

it("resynchronizes dependencies before subscribing to a stale branch", () => {
	let useFirst = true;
	const unsubscribe = vi.fn();
	const trigger = {
		getSnapshot: () => useFirst,
		subscribe(notify: () => void) {
			useFirst = false;
			notify();
			return unsubscribe;
		},
	};
	const one = memoryState(1);
	const subscribe = vi.spyOn(one, "subscribe");
	const two = memoryState(3);
	const odd = derived((read) => read(read(trigger) ? one : two) % 2);
	const changed = vi.fn();
	const stop = odd.subscribe(changed);
	expect(subscribe).not.toHaveBeenCalled();
	expect(changed).not.toHaveBeenCalled();
	two.set(4);
	expect(changed).toHaveBeenCalledOnce();
	stop();
	expect(unsubscribe).toHaveBeenCalledOnce();
});

it("recovers through a newly selected input after a projection fails", () => {
	const primary = memoryState(1);
	const fallback = memoryState(0);
	const offline = memoryState(false);
	const unitCost = derived((read) => {
		const count = read(read(offline) ? fallback : primary);
		if (!count) throw new Error("No units available");
		return 30 / count;
	});
	const values: number[] = [];
	const stop = unitCost.subscribe(() => values.push(unitCost.getSnapshot()));
	offline.set(true);
	expect(() => unitCost.getSnapshot()).toThrow("No units available");
	fallback.set(3);
	expect(values).toEqual([10]);
	expect(unitCost.getSnapshot()).toBe(10);
	stop();
	fallback.set(5);
	expect(values).toEqual([10]);
});

it("resumes a conditional projection without requiring its subscriber to poll", () => {
	const ready = memoryState(false);
	const quantity = memoryState(0);
	const subtotal = derived((read) => {
		if (!read(ready)) return "Starting";
		const amount = read(quantity);
		if (amount === 0) throw new Error("Waiting");
		return String(amount * 4);
	});
	const text = derived((read) => read(subtotal).toUpperCase());
	const status = vi.fn();
	const stop = text.subscribe(() => status(text.getSnapshot()));
	ready.set(true);
	expect(status).not.toHaveBeenCalled();
	quantity.set(2);
	expect(status).toHaveBeenCalledExactlyOnceWith("8");
	stop();
});

it("checks a shared input by dependency, regardless of how many paths lead to it", () => {
	const input = memoryState(4);
	const reads = vi.spyOn(input, "getSnapshot");
	let level: ReadableState<number> = input;
	for (let i = 0; i < 12; i++) {
		const previous = level;
		const high = derived((read) => read(previous) + 1);
		const low = derived((read) => read(previous) - 1);
		level = derived((read) => (read(high) + read(low)) / 2);
	}
	expect(level.getSnapshot()).toBe(4);
	expect(reads.mock.calls.length).toBeLessThanOrEqual(2);
	reads.mockClear();
	expect(level.getSnapshot()).toBe(4);
	expect(reads.mock.calls.length).toBeLessThanOrEqual(2);
	input.set(5);
	expect(level.getSnapshot()).toBe(5);
});

it("reports each failure once to nested subscribers and delivers recovery even at the old value", () => {
	const sample = memoryState(5);
	const valid = derived((read) => {
		const value = read(sample);
		if (value < 1) throw new RangeError("Needs a positive sample");
		return value;
	});
	const result = derived((read) => read(valid) * 2);
	const failures: unknown[] = [];
	const values: number[] = [];
	const stopEarly = valid.subscribe(
		() => {},
		() => {
			throw Error("consumer failed");
		},
	);
	const stop = result.subscribe(
		() => values.push(result.getSnapshot()),
		(error) => failures.push(error),
	);
	sample.set(0);
	sample.set(-1);
	expect(failures).toEqual([new RangeError("Needs a positive sample")]);
	expect(() => result.getSnapshot()).toThrow("Needs a positive sample");
	sample.set(5);
	expect(values).toEqual([10]);
	sample.set(-2);
	sample.set(8);
	expect(failures).toHaveLength(2);
	expect(values).toEqual([10, 16]);
	stopEarly();
	stop();
	sample.set(-3);
	expect(failures).toHaveLength(2);
});

it("subscribes through an unavailable input and retries only when the inputs change", () => {
	const useSaved = memoryState(false);
	const items = memoryState<number[]>([]);
	const pick = vi.fn((values: number[]) => {
		const first = values[0];
		if (first === undefined) throw new Error("Waiting for items");
		return first;
	});
	const saved = derived((read) => pick(read(items)));
	const current = derived((read) => (read(useSaved) ? read(saved) : 0));
	const report = vi.fn();
	const shown: number[] = [];
	const stop = current.subscribe(() => shown.push(current.getSnapshot()), report);
	useSaved.set(true);
	expect(report).toHaveBeenCalledExactlyOnceWith(new Error("Waiting for items"));
	expect(() => current.getSnapshot()).toThrow("Waiting for items");
	expect(() => saved.getSnapshot()).toThrow("Waiting for items");
	items.set([7]);
	expect(shown).toEqual([7]);
	expect(pick).toHaveBeenCalledTimes(2);
	stop();
});

it("waits for an initially failing store only when the reader handles errors", () => {
	const readiness = memoryState(false);
	const unavailable = new Error("Pending");
	const external = {
		subscribe: readiness.subscribe,
		getSnapshot() {
			if (!readiness.getSnapshot()) throw unavailable;
			return 9;
		},
	};
	const view = derived((read) => read(external) + 2);
	const rejected = vi.fn();
	expect(() => view.subscribe(rejected)).toThrow(unavailable);
	const output = vi.fn();
	const alert = vi.fn();
	const stop = view.subscribe(() => output(view.getSnapshot()), alert);
	expect(alert).toHaveBeenCalledExactlyOnceWith(unavailable);
	readiness.set(true);
	expect(rejected).not.toHaveBeenCalled();
	expect(output).toHaveBeenCalledExactlyOnceWith(11);
	stop();
});

it("respects an adapter's replacement getter when composing a view", () => {
	const amount = memoryState(2);
	const subtotal = derived((read) => read(amount) * 3);
	const adjusted = { ...subtotal, getSnapshot: () => subtotal.getSnapshot() + 7 };
	const invoice = derived((read) => read(adjusted));
	expect(invoice.getSnapshot()).toBe(13);
	amount.set(4);
	expect(invoice.getSnapshot()).toBe(19);
});
