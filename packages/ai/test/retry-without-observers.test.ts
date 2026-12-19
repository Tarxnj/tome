import { expect, test, vi } from "vitest";
import { fauxAssistantMessage } from "../src/providers/faux.ts";
import { retryAssistantCall } from "../src/utils/retry.ts";

test.each(["stop", "aborted"] as const)(
	"an initial %s response needs no retry and emits no retry callbacks",
	async (stopReason) => {
		const final = fauxAssistantMessage("Finished", { stopReason });
		const produce = vi.fn(async () => final);
		const scheduled = vi.fn(),
			started = vi.fn(),
			finished = vi.fn();
		expect(
			await retryAssistantCall(produce, { enabled: true, maxRetries: 3, baseDelayMs: 1 }, undefined, {
				onRetryScheduled: scheduled,
				onRetryAttemptStart: started,
				onRetryFinished: finished,
			}),
		).toBe(final);
		expect(produce).toHaveBeenCalledOnce();
		expect(scheduled).not.toHaveBeenCalled();
		expect(started).not.toHaveBeenCalled();
		expect(finished).not.toHaveBeenCalled();
	},
);

test.each(["stop", "aborted", "error"] as const)(
	"retry reaches a terminal %s result without an observer object",
	async (stopReason) => {
		const final = fauxAssistantMessage("Finished", {
			stopReason,
			...(stopReason === "error" ? { errorMessage: "Account requires payment" } : {}),
		});
		let requests = 0;
		const result = await retryAssistantCall(
			async () =>
				++requests === 1
					? fauxAssistantMessage("", { stopReason: "error", errorMessage: "503 service unavailable" })
					: final,
			{ enabled: true, maxRetries: 1, baseDelayMs: 0 },
			undefined,
		);
		expect(result).toBe(final);
		expect(requests).toBe(2);
	},
);

test("reports a failed retry hook once without making another request", async () => {
	const failure = new Error("Session closed");
	const finished = vi.fn();
	const produce = vi.fn(async () =>
		fauxAssistantMessage("", { stopReason: "error", errorMessage: "503 service unavailable" }),
	);
	await expect(
		retryAssistantCall(produce, { enabled: true, maxRetries: 2, baseDelayMs: 0 }, undefined, {
			onRetryAttemptStart() {
				throw failure;
			},
			onRetryFinished: finished,
		}),
	).rejects.toBe(failure);
	expect(produce).toHaveBeenCalledOnce();
	expect(finished).toHaveBeenCalledExactlyOnceWith(false, 1, "Session closed");
});
