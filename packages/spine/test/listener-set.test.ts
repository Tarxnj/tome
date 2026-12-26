import { closeOnce, ListenerSet } from "@tome/spine/observer";
import { expect, it, vi } from "vitest";

it("shares a synchronous shutdown error with all callers without retrying", async () => {
	const error = new Error("Could not close");
	const shutdown = vi.fn(() => {
		throw error;
	});
	const close = closeOnce(shutdown);
	await expect(close()).rejects.toBe(error);
	await expect(close()).rejects.toBe(error);
	expect(shutdown).toHaveBeenCalledTimes(1);
});

it("clears only the registrations present before the final listener's cleanup", () => {
	const listeners = new ListenerSet<[string]>();
	const receive = vi.fn();
	const detach = listeners.subscribe(receive, () => listeners.subscribe(receive));
	expect(listeners.subscribe(receive)).toBe(detach);
	const active = listeners.snapshot();
	listeners.clear();
	expect(detach()).toBe(false);
	for (const publish of active) publish("stale");
	for (const publish of listeners.snapshot()) publish("current");
	expect(receive.mock.calls).toEqual([["current"]]);
});
