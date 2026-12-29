import { describe, expect, it, vi } from "vitest";
import { cancellationSource, forwardAbort } from "../src/context/cancellation-source.ts";
import { raceWithAbort, scheduleDeadline } from "../src/platform.ts";
import { jsonEqual } from "../src/json.ts";

describe("json and cancellation values", () => {
	it("ignores already-aborted or self forwardAbort targets and guards cancellationSource against cycles", () => {
		const already = new AbortController();
		already.abort("independent");
		const external = new AbortController();
		external.abort("external");
		forwardAbort(already, external.signal);
		expect(cancellationSource(already.signal)).toBe(already.signal);

		const self = new AbortController();
		forwardAbort(self, self.signal);
		expect(cancellationSource(self.signal)).toBe(self.signal);
	});

	it("handles sparse arrays and non-enumerable own properties accurately in jsonEqual", () => {
		const sparse = new Array(2);
		sparse[1] = 1;
		expect(jsonEqual(sparse, [2, 1])).toBe(false);
		expect(jsonEqual(sparse, [undefined, 1])).toBe(false);

		const right = { b: 2 };
		Object.defineProperty(right, "a", { value: 1, enumerable: false });
		expect(jsonEqual({ a: 1 }, right)).toBe(false);
	});

	it("rejects NaN deadlines and non-plain objects in jsonEqual", () => {
		expect(() => scheduleDeadline(Number.NaN, () => {})).toThrow(RangeError);
		expect(jsonEqual(new Date(0), new Date(1))).toBe(false);
		expect(jsonEqual(new Map([["a", 1]]), {})).toBe(false);
		expect(jsonEqual(Object.create(null), {})).toBe(true);
	});
});

it("requires a lexical cleanup scope on hosts without Node async context", async () => {
	vi.resetModules();
	const loader = vi.spyOn(process, "getBuiltinModule").mockReturnValue(undefined);
	try {
		const { createAsyncScope } = await import("../src/platform.ts");
		const scope = createAsyncScope<boolean>();
		expect(scope.getStore()).toBeUndefined();
		expect(scope.exit(() => 17)).toBe(17);
		expect(() => scope.run(true, () => 0)).toThrow(/withCleanup/);
	} finally {
		loader.mockRestore();
		vi.resetModules();
	}
});

it.each(["before", "during"])("supplies an Error when the abort reason is null %s a wait", async (phase) => {
	const controller = new AbortController();
	const pending = Promise.withResolvers<never>();
	if (phase === "before") controller.abort(null);
	const result = raceWithAbort(pending.promise, controller.signal);
	if (phase === "during") controller.abort(null);
	await expect(result).rejects.toThrow("Aborted");
	pending.reject(new Error("late failure"));
});
