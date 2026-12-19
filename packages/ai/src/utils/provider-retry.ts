import { operationSignal } from "./abort.ts";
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
function delay(error: ProviderError, attempt: number, limit = 60_000): number {
	const millis = error.headers?.get("retry-after-ms");
	let value: number | undefined;
	if (millis) {
		const trimmed = millis.trim();
		const number = trimmed ? Number(trimmed) : Number.NaN;
		if (Number.isFinite(number)) value = number;
	}
	if (value === undefined) {
		const seconds = error.headers?.get("retry-after");
		if (seconds) {
			const trimmed = seconds.trim();
			const number = trimmed ? Number(trimmed) : Number.NaN;
			const parsed = Number.isNaN(number) ? Date.parse(trimmed) - Date.now() : number * 1000;
			if (Number.isFinite(parsed)) value = parsed;
		}
	}
	if (value === undefined) return Math.min(0.5 * 2 ** attempt, 8) * 1000 * (1 - Math.random() * 0.25);
	if (limit > 0 && value > limit)
		throw new Error(
			`Server requested ${Math.ceil(value / 1000)}s retry delay (max: ${Math.ceil(limit / 1000)}s). ${error.message}`,
		);
	return value;
}
export async function retryProviderRequest<T>(
	request: () => Promise<T>,
	options: ProviderRetryOptions = {},
): Promise<T> {
	const maximum = options.maxRetries ?? 0;
	for (let attempt = 0; ; attempt++) {
		try {
			return await request();
		} catch (error) {
			if (options.signal?.aborted) throw aborted();
			// SDKs reject HTTP failures before returning a Response to the adapter.
			if (isProviderError(error) && error.status !== undefined)
				await options.onErrorResponse?.({
					status: error.status,
					headers: error.headers ? headersToRecord(error.headers) : {},
				});
			if (
				attempt >= maximum ||
				!isProviderError(error) ||
				!retryable(error) ||
				(error.status !== undefined && options.noRetryStatuses?.includes(error.status))
			)
				throw error;
			const ms = delay(error, attempt, options.maxRetryDelayMs);
			try {
				await sleep(Math.max(0, ms), operationSignal(options.signal));
			} catch {
				throw aborted();
			}
		}
	}
}
