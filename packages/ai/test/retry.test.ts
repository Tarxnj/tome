import { getEventListeners } from "node:events";
import { expect, it } from "vitest";
import { fauxAssistantMessage } from "../src/providers/faux.ts";
import { retryAssistantCall } from "../src/utils/retry.ts";

it("does not start an assistant request that was cancelled or has an unbounded retry count", async () => {
	const policy = { enabled: true, maxRetries: 1, baseDelayMs: 0 };
	let requests = 0;
	const produce = async () => {
		requests++;
		return fauxAssistantMessage([]);
	};
	await expect(retryAssistantCall(produce, policy, AbortSignal.abort())).rejects.toMatchObject({ name: "AbortError" });
	await expect(retryAssistantCall(produce, { ...policy, maxRetries: NaN }, undefined)).rejects.toThrow(/maxRetries/);
	expect(requests).toBe(0);
});

it("releases a completed backoff cancellation listener before the operation aborts", async () => {
	const controller = new AbortController();
	const response = fauxAssistantMessage([]);
	let calls = 0;
	try {
		const result = await retryAssistantCall(
			async () =>
				++calls === 1 ? fauxAssistantMessage([], { stopReason: "error", errorMessage: "server_busy" }) : response,
			{ enabled: true, maxRetries: 1, baseDelayMs: 0 },
			controller.signal,
		);
		expect(result).toBe(response);
		expect(calls).toBe(2);
		expect(getEventListeners(controller.signal, "abort")).toHaveLength(0);
	} finally {
		controller.abort();
	}
	expect(getEventListeners(controller.signal, "abort")).toHaveLength(0);
});
