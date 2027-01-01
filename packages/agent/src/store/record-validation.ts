import { UsageSchema } from "@tome/ai/providers/model-schema";
import type { Usage } from "@tome/ai";
import type { SignalSubscription } from "@tome/core/engine";
import type { AppendEntriesOptions, StateWriteOptions } from "./conversation-store.ts";
import { cloneJson, copyJson, type JsonObject } from "@tome/kit/json";
import { Type } from "typebox";
import { Check } from "typebox/value";
import type { ActiveRunRecord, ForkStatePolicy } from "../conversations/conversation-records.ts";
import { entryId, submissionId, validateStorageKey } from "../conversations/record-ids.ts";

/** Save the exact retry, accounting and memo keys used for the write. */
export function captureAppendOptions(options?: AppendEntriesOptions): AppendEntriesOptions | undefined {
	if (!options) return undefined;
	const { usage, memo, ...fields } = options;
	const meter = usage && cloneJson(usage);
	const receipt = memo && { ...memo };
	if (fields.idempotencyKey !== undefined) validateStorageKey(fields.idempotencyKey, "Idempotency key");
	if (meter) validateStorageKey(meter.key, "Usage key");
	if (receipt) validateStorageKey(receipt.scopeKey, "Memo scope key");
	return { ...fields, ...(meter && { usage: meter }), ...(receipt && { memo: receipt }) };
}

/** Capture only the retry key owned by this operation. A memo has its own key. */
export function captureStateOptions(request: StateWriteOptions | undefined, mode: "write" | "memo"): StateWriteOptions {
	const forkPolicy = request?.forkPolicy;
	const idempotencyKey = mode === "write" ? request?.idempotencyKey : undefined;
	if (idempotencyKey !== undefined) validateStorageKey(idempotencyKey, "Idempotency key");
	return {
		...(forkPolicy !== undefined && { forkPolicy: readForkPolicy(forkPolicy) }),
		...(idempotencyKey !== undefined && { idempotencyKey }),
	};
}

/** Check a signal address before it reaches a storage driver. */
export function validateSignalAddress(runId: string, signal: string, key: string): void {
	validateStorageKey(runId, "Signal run ID");
	validateStorageKey(signal, "Signal name");
	validateStorageKey(key, "Signal key");
}

/** Preserve subscription order and detach each validated address before waiting for a transaction. */
export function captureSignalTargets(
	runId: string,
	targets: readonly SignalSubscription[],
	consumerKey?: string,
): SignalSubscription[] {
	if (!Array.isArray(targets)) throw new TypeError("Invalid signal subscriptions");
	if (!targets.length) validateStorageKey(runId, "Signal run ID");
	if (consumerKey !== undefined) validateStorageKey(consumerKey, "Signal consumer key");
	return Array.from(targets, ({ signal, key }: SignalSubscription) => {
		validateSignalAddress(runId, signal, key);
		return { signal, key };
	});
}

/** Validate a progress address or run-wide progress filter. */
export function validateProgressAddress(runId: string, key?: string): void {
	validateStorageKey(runId, "Progress run ID");
	if (key !== undefined) validateStorageKey(key, "Progress key");
}

const natural = Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER });
const runSchema = Type.Object({
	runId: Type.String(),
	startedAt: Type.Number(),
	turn: natural,
	firstEntryId: Type.Optional(natural),
	submissions: Type.Array(natural),
	pendingDispatch: Type.Optional(Type.Union([Type.Literal(true), Type.Object({ parentRunId: Type.String() })])),
});

/** Decode a persisted run and validate its submission and entry IDs before recovery. */
export function parseActiveRun(text: string): ActiveRunRecord {
	const value: unknown = JSON.parse(text);
	if (!Check(runSchema, value)) throw new TypeError("Invalid active run record");
	const { firstEntryId, submissions, ...run } = value;
	return {
		...run,
		submissions: submissions.map(submissionId),
		...(firstEntryId === undefined ? {} : { firstEntryId: entryId(firstEntryId) }),
	};
}

function usageRecord(value: unknown): Usage {
	if (!Check(UsageSchema, value)) throw new TypeError("Invalid usage record");
	return value;
}

/** Keep older usage rows readable even when they cannot safely accept new charges. */
export function parseUsage(text: string): Usage {
	return usageRecord(JSON.parse(text));
}

const categories = ["input", "output", "cacheRead", "cacheWrite"] as const;
const tokenFields = [...categories, "totalTokens", "cacheWrite1h", "reasoning", "imageOutput"] as const;
const priceFields = [...categories, "total"] as const;

/** Check each operand and the result so an invalid charge cannot hide in a valid total. */
export function checkedUsage(usage: Usage): Usage {
	usageRecord(usage);
	for (const field of tokenFields) {
		const count = usage[field];
		if (count !== undefined && (!Number.isSafeInteger(count) || count < 0))
			throw new RangeError(`Invalid usage count for ${field}`);
	}
	for (const field of priceFields) {
		const price = usage.cost[field];
		if (!Number.isFinite(price) || price < 0) throw new RangeError(`Invalid usage cost for ${field}`);
	}
	return usage;
}

/** Validate and detach metadata before handing it to a store or caller. */
export function copyMetadata(input: unknown): JsonObject {
	const value = copyJson(input, { omitUndefinedProperties: true });
	if (!value || typeof value !== "object" || Array.isArray(value))
		throw new TypeError("Expected conversation metadata to be an object");
	return value;
}

/** Reject unknown state visibility rules before inheriting a value or writing another version. */
export function readForkPolicy(value: unknown): ForkStatePolicy {
	if (value === "asOf" || value === "current" || value === "initial") return value;
	throw new TypeError("Invalid state fork policy");
}
