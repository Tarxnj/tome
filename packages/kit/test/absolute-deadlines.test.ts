import { it, vi, expect } from "vitest";
import { scheduleDeadline } from "../src/platform.ts";

it.each([0, 100])("does not fire or rearm a cancelled deadline when the clock returns %d", async (value) => {
	vi.useFakeTimers();
	try {
		const fire = vi.fn();
		let starting = true;
		const cancel = scheduleDeadline(100, fire, {
			now() {
				if (starting) return 0;
				cancel();
				return value;
			},
		});
		starting = false;
		await vi.advanceTimersByTimeAsync(100);
		expect(fire).not.toHaveBeenCalled();
		expect(vi.getTimerCount()).toBe(0);
	} finally {
		vi.useRealTimers();
	}
});
