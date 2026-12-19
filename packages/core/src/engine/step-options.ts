import { DEFAULT_STEP_TIMEOUT_MS, type StepOptions } from "./durable-engine.ts";

/** Engines share a five-minute step deadline. Zero and positive infinity disable it. */
export function resolveDefaultStepTimeout(timeoutMs = DEFAULT_STEP_TIMEOUT_MS): number {
	if (typeof timeoutMs !== "number" || Number.isNaN(timeoutMs) || timeoutMs < 0)
		throw new RangeError("Engine defaultStepTimeoutMs must be a non-negative number");
	return timeoutMs === Infinity ? 0 : timeoutMs;
}

/** Validate an unrecorded step before dispatch. Delay is measured from the end of a failed attempt, starting at one. */
export function resolveStepOptions(stepKey: string, options?: StepOptions) {
	const { maxAttempts = 1, initialDelayMs = 100, maxDelayMs = 5000, backoffCoefficient = 2 } = options?.retry ?? {};
	if (
		!Number.isSafeInteger(maxAttempts) ||
		maxAttempts < 0 ||
		!Number.isFinite(initialDelayMs) ||
		initialDelayMs < 0 ||
		!Number.isFinite(maxDelayMs) ||
		maxDelayMs < 0 ||
		!Number.isFinite(backoffCoefficient) ||
		backoffCoefficient < 0
	)
		throw new RangeError(`Invalid retry options for step "${stepKey}"`);
	for (const field of ["timeoutMs", "heartbeatTimeoutMs"] as const) {
		const value = options?.[field];
		if (value !== undefined && (!Number.isFinite(value) || value < 0))
			throw new RangeError(`Invalid ${field} for step "${stepKey}"`);
	}
	return {
		maxAttempts: Math.max(1, maxAttempts),
		backoffCoefficient,
		delayMs(attempt: number): number {
			if (initialDelayMs === 0) return 0;
			return Math.min(Math.ceil(maxDelayMs), Math.round(initialDelayMs * backoffCoefficient ** (attempt - 1)));
		},
	};
}
