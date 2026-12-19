import { resolveDefaultStepTimeout, resolveStepOptions } from "@tome/core/engine";
import { watchActivityDeadlines } from "@tome/core/host";
import { expect, test, vi } from "vitest";

test("a retry starts at 100ms and caps at five seconds unless overridden", () => {
	const defaults = resolveStepOptions("fetch");
	expect(defaults.maxAttempts).toBe(1);
	expect([1, 2, 6, 7, 10].map(defaults.delayMs)).toEqual([100, 200, 3200, 5000, 5000]);
	const immediate = resolveStepOptions("fetch", { retry: { maxAttempts: 0, initialDelayMs: 0 } });
	expect(immediate.maxAttempts).toBe(1);
	expect(immediate.delayMs(2000)).toBe(0);
	const custom = resolveStepOptions("fetch", {
		retry: { maxAttempts: 3, initialDelayMs: 10, maxDelayMs: 25, backoffCoefficient: 1.5 },
	});
	expect(custom.maxAttempts).toBe(3);
	expect([1, 2, 3, 4].map(custom.delayMs)).toEqual([10, 15, 23, 25]);
	for (const invalid of [NaN, Infinity, -1]) {
		expect(() => resolveStepOptions("a", { timeoutMs: invalid })).toThrow(/timeoutMs/);
		expect(() => resolveStepOptions("b", { heartbeatTimeoutMs: invalid })).toThrow(/heartbeatTimeoutMs/);
		expect(() => resolveStepOptions("c", { retry: { maxDelayMs: invalid } })).toThrow(/retry/);
	}
});

test("a heartbeat renews only the idle deadline and cannot restart a finished attempt", () => {
	vi.useFakeTimers();
	try {
		const controller = new AbortController();
		const active = watchActivityDeadlines(controller, "read", 25, 10);
		for (let i = 0; i < 3; i++) {
			vi.advanceTimersByTime(8);
			active.heartbeat();
			expect(controller.signal.aborted).toBe(false);
		}
		vi.advanceTimersByTime(1);
		expect(controller.signal.reason.message).toContain("timed out");
		active.close();
		const idle = new AbortController();
		const second = watchActivityDeadlines(idle, "read", 0, 10);
		vi.advanceTimersByTime(10);
		expect(idle.signal.reason.message).toContain("heartbeat");
		second.close();
		const done = new AbortController();
		const third = watchActivityDeadlines(done, "read", 100, 10);
		third.close();
		third.heartbeat();
		expect(vi.getTimerCount()).toBe(0);
	} finally {
		vi.useRealTimers();
	}
});

test("engine deadlines are consistent across adapters", () => {
	expect(resolveDefaultStepTimeout()).toBe(300_000);
	expect(resolveDefaultStepTimeout(250)).toBe(250);
	for (const disabled of [0, Infinity]) expect(resolveDefaultStepTimeout(disabled)).toBe(0);
	for (const invalid of [-1, NaN, -Infinity]) expect(() => resolveDefaultStepTimeout(invalid)).toThrow(RangeError);
});
