import { UsageSchema } from "@tome/ai/providers/model-schema";
import type { Usage } from "@tome/ai";
import { copyJson, type JsonObject } from "@tome/core/json";
import { Type } from "typebox";
import { Check } from "typebox/value";
import type { ActiveRunRecord } from "../conversations/conversation-records.ts";
import { entryId, submissionId } from "../conversations/record-ids.ts";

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

/** Read persisted usage before adding another delta. */
export function parseUsage(text: string): Usage {
	const value: unknown = JSON.parse(text);
	if (!Check(UsageSchema, value)) throw new TypeError("Invalid usage record");
	return value;
}

/** Validate and detach metadata before handing it to a store or caller. */
export function copyMetadata(input: unknown): JsonObject {
	const value = copyJson(input, { omitUndefinedProperties: true });
	if (!value || typeof value !== "object" || Array.isArray(value))
		throw new TypeError("Expected conversation metadata to be an object");
	return value;
}
