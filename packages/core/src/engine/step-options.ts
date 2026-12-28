import { isEngineKey } from "./run-record.ts";
import { DEFAULT_STEP_TIMEOUT_MS, type StepOptions } from "./durable-engine.ts";
import type { EngineJournalEntry } from "./persisted-records.ts";

/** Reject a journaled operation whose kind or activity no longer matches the requested step. */
export function assertStepMatches(
	entry: EngineJournalEntry | Pick<EngineJournalEntry, "kind" | "runId" | "activity">,
	stepKey: string,
	activityName: string,
	options?: StepOptions,
): void {
	if (
		entry.kind !== "step" ||
		(entry.activity !== undefined && entry.activity !== activityName && entry.activity !== options?.previousActivity)
	) {
		throw new Error(
			`Replay mismatch for step "${stepKey}" in run ${entry.runId}: journaled activity "${entry.activity ?? entry.kind}", called "${activityName}"`,
		);
	}
}

/** Round absolute waits up to the millisecond precision used by saved run records. */
export function resolveWakeAt(
	stepKey: string,
	timestampMs: number,
	kind: "sleepUntil" | "waitForSignal" = "sleepUntil",
): number {
	if (!Number.isFinite(timestampMs) || !Number.isSafeInteger(Math.ceil(timestampMs))) {
		const field = kind === "sleepUntil" ? "sleepUntil timestampMs" : "waitForSignal deadlineMs";
		throw new RangeError(`${field} must be a finite number within safe millisecond range for step "${stepKey}"`);
	}
	return Math.ceil(timestampMs);
}

/** SQL workers stop reclaiming interrupted runs after this many retries. Only explicit Infinity removes the ceiling. */
export function resolveMaxReclaims(maxReclaims = 5): number {
	if (maxReclaims !== Infinity && (!Number.isSafeInteger(maxReclaims) || maxReclaims < 0)) {
		throw new RangeError("Engine maxReclaims must be a non-negative safe integer or Infinity");
	}
	return maxReclaims;
}

/** Engines share a five-minute step deadline. Zero and positive infinity disable it. */
export function resolveDefaultStepTimeout(timeoutMs = DEFAULT_STEP_TIMEOUT_MS): number {
	if (typeof timeoutMs !== "number" || Number.isNaN(timeoutMs) || timeoutMs < 0)
		throw new RangeError("Engine defaultStepTimeoutMs must be a non-negative number");
	return timeoutMs === Infinity ? 0 : timeoutMs;
}

function assertStepKey(key: string): void {
	if (!isEngineKey(key)) throw new TypeError("Workflow stepKey must be non-empty Unicode text without NUL");
}

/** Capture the deadlines and retry policy of an unrecorded step before dispatch. Delay is measured from the end of a failed attempt, starting at one. */
export function resolveStepOptions(stepKey: string, options?: StepOptions) {
	assertStepKey(stepKey);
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
	const deadlines = { timeoutMs: options?.timeoutMs, heartbeatTimeoutMs: options?.heartbeatTimeoutMs };
	for (const field of ["timeoutMs", "heartbeatTimeoutMs"] as const) {
		const value = deadlines[field];
		if (value !== undefined && (!Number.isFinite(value) || value < 0))
			throw new RangeError(`Invalid ${field} for step "${stepKey}"`);
	}
	return {
		...deadlines,
		maxAttempts: Math.max(1, maxAttempts),
		backoffCoefficient,
		delayMs(attempt: number): number {
			if (initialDelayMs === 0) return 0;
			return Math.min(Math.ceil(maxDelayMs), Math.round(initialDelayMs * backoffCoefficient ** (attempt - 1)));
		},
	};
}

/** Reserve a journal key before the first await of an operation in this replay. */
export function recordStepKey(seen: Set<string>, runId: string, key: string): void {
	assertStepKey(key);
	if (seen.has(key)) throw new Error(`Duplicate stepKey "${key}" within replay of run ${runId}`);
	seen.add(key);
}
