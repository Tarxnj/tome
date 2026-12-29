import { Type } from "typebox";
import { afterEach, expect, it, vi } from "vitest";
import { createPresence } from "../src/objects/index.ts";

afterEach(() => vi.useRealTimers());
const value = Type.Object({ cursor: Type.Number({ minimum: 0, maximum: 1 }) }, { additionalProperties: false });

it("keeps scoped publisher values detached, replaces a publisher, and expires a missing heartbeat", () => {
	vi.useFakeTimers();
	const presence = createPresence(value, { lifetimeMs: 100 });
	const pointer = { cursor: 0.25 };
	presence.publish("room", "authenticated-one", pointer);
	presence.publish("other-room", "authenticated-one", { cursor: 0.75 });
	pointer.cursor = 0.5;
	expect(presence.snapshot("room")).toEqual([{ key: "authenticated-one", value: { cursor: 0.25 } }]);
	vi.advanceTimersByTime(50);
	presence.publish("room", "authenticated-one", { cursor: 1 });
	vi.advanceTimersByTime(60);
	expect(presence.snapshot("other-room")).toEqual([]);
	expect(presence.snapshot("room")).toEqual([{ key: "authenticated-one", value: { cursor: 1 } }]);
	presence.remove("room", "authenticated-one");
	expect(presence.snapshot("room")).toEqual([]);
});

it("rejects unbounded or invalid presence without evicting another authenticated publisher", () => {
	vi.useFakeTimers();
	const presence = createPresence(value, { maxEntries: 2, maxPerScope: 1, lifetimeMs: 100 });
	presence.publish("one", "first", { cursor: 0 });
	expect(() => presence.publish("one", "second", { cursor: 0 })).toThrow(RangeError);
	presence.publish("two", "second", { cursor: 1 });
	expect(() => presence.publish("three", "third", { cursor: 0 })).toThrow(RangeError);
	expect(() => presence.publish("one", "first", { cursor: 2 })).toThrow();
	expect(presence.snapshot("one")).toEqual([{ key: "first", value: { cursor: 0 } }]);
	vi.advanceTimersByTime(100);
	presence.publish("three", "third", { cursor: 0.5 });
	expect(presence.snapshot("three")).toHaveLength(1);
	presence.clear();
	expect(presence.snapshot("three")).toEqual([]);
	expect(() => createPresence(value, { lifetimeMs: Infinity })).toThrow(RangeError);
});

it("keeps the other publishers when leave is repeated and drops stale values after six seconds", () => {
	vi.useFakeTimers();
	const room = createPresence(value);
	for (const key of ["a", "b"]) room.publish("review", key, { cursor: 0 });
	room.remove("review", "a");
	room.remove("review", "a");
	room.remove("missing", "b");
	vi.advanceTimersByTime(5999);
	expect(room.snapshot("review")).toEqual([{ key: "b", value: { cursor: 0 } }]);
	vi.advanceTimersByTime(1);
	expect(room.snapshot("review")).toEqual([]);
});
