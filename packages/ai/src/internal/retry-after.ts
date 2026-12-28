/** A valid millisecond hint takes precedence over the standard seconds or date header. */
export function retryAfterMs(headers: Headers | undefined): number | undefined {
	const millis = headers?.get("retry-after-ms")?.trim();
	if (millis && Number.isFinite(Number(millis))) return Math.max(0, Number(millis));
	const seconds = headers?.get("retry-after")?.trim();
	if (!seconds) return;
	const value = Number(seconds);
	const parsed = Number.isNaN(value) ? Date.parse(seconds) - Date.now() : value * 1000;
	return Number.isFinite(parsed) ? Math.max(0, parsed) : undefined;
}

export function retryDelayLimit(value = 60_000): number {
	if (!Number.isFinite(value) || value < 0) throw new Error("maxRetryDelayMs must be finite and nonnegative");
	return value;
}

function duration(ms: number) {
	return ms % 1000 === 0 ? `${ms / 1000}s` : `${ms}ms`;
}

export function retryLimitMessage(delay: number, maximum: number) {
	return `Server requested ${duration(delay)} retry delay (max: ${duration(maximum)})`;
}
