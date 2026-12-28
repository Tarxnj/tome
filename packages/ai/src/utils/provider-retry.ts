import { retryAfterMs, retryDelayLimit, retryLimitMessage } from "../internal/retry-after.ts";
import { waitForObserver } from "../internal/stream-cleanup.ts";
import { operationSignal } from "./abort.ts";
import { retryLimit } from "./retry.ts";
import { sleep } from "./sleep.ts";
import type { ProviderResponse } from "../types.ts";
import { headersToRecord } from "./headers.ts";

interface ProviderRetryOptions {
	maxRetries?: number | undefined;
	maxRetryDelayMs?: number | undefined;
	signal?: AbortSignal | undefined;
	noRetryStatuses?: readonly number[];
	onErrorResponse?: ((response: ProviderResponse) => void | Promise<void>) | undefined;
}
interface ProviderError extends Error {
	status: number | undefined;
	headers: Headers | undefined;
}
function isProviderError(error: unknown): error is ProviderError {
	return (
		error instanceof Error &&
		"status" in error &&
		"headers" in error &&
		(error.status === undefined || typeof error.status === "number") &&
		(error.headers === undefined || error.headers instanceof Headers)
	);
}
function aborted(): Error {
	const error = new Error("Request aborted");
	error.name = "AbortError";
	return error;
}
function retryable(error: ProviderError): boolean {
	const header = error.headers?.get("x-should-retry");
	return (
		header === "true" ||
		(header !== "false" &&
			(error.status === undefined ||
				error.status === 408 ||
				error.status === 409 ||
				error.status === 429 ||
				(typeof error.status === "number" && error.status >= 500)))
	);
}
function delay(error: ProviderError, attempt: number, limit: number): number {
	const value = retryAfterMs(error.headers);
	if (value === undefined) return Math.min(0.5 * 2 ** attempt, 8) * 1000 * (1 - Math.random() * 0.25);
	if (limit > 0 && value > limit) throw new Error(`${retryLimitMessage(value, limit)}. ${error.message}`);
	return value;
}
export async function retryProviderRequest<T>(
	request: () => Promise<T>,
	options: ProviderRetryOptions = {},
): Promise<T> {
	const maximum = retryLimit(options.maxRetries ?? 0),
		maximumDelay = retryDelayLimit(options.maxRetryDelayMs);
	for (let attempt = 0; ; attempt++) {
		if (options.signal?.aborted) throw aborted();
		try {
			return await request();
		} catch (error) {
			if (options.signal?.aborted) throw aborted();
			// SDKs reject HTTP failures before returning a Response to the adapter.
			if (isProviderError(error) && error.status !== undefined && options.onErrorResponse) {
				const pending = options.onErrorResponse({
					status: error.status,
					headers: error.headers ? headersToRecord(error.headers) : {},
				});
				await waitForObserver(pending, options.signal);
				if (options.signal?.aborted) throw aborted();
			}
			if (
				attempt >= maximum ||
				!isProviderError(error) ||
				!retryable(error) ||
				(error.status !== undefined && options.noRetryStatuses?.includes(error.status))
			)
				throw error;
			const ms = delay(error, attempt, maximumDelay);
			try {
				await sleep(ms, operationSignal(options.signal));
			} catch {
				throw aborted();
			}
		}
	}
}
