import { parseJson } from "@tome/spine/json";
import { Type, type Static } from "typebox";
import { Check } from "typebox/value";
import type { SubmissionRecord } from "../conversations/conversation-records.ts";
import type { DrainBoundaryResult, SettleRunResult } from "./conversation-store.ts";
import { historySchemas } from "./history-validation.ts";

function buildSchemas() {
	const { entry, entries, edits, id, messages, input } = historySchemas();
	const text = Type.String();
	const optional = Type.Optional;
	const delivery = Type.Enum(["steer", "followUp", "reject"]);
	const body = Type.Object({
		kind: text,
		timestamp: optional(Type.Number()),
		head: optional(Type.Union([id, Type.Literal("self")])),
		model: optional(messages),
		edits: optional(edits),
	});
	const common = {
		requestId: optional(text),
		notify: optional(Type.Object({ runId: text, key: text, signal: optional(text) })),
	};
	const user = {
		...common,
		type: Type.Literal("input"),
		whenBusy: optional(delivery),
		whenIdle: optional(Type.Literal("reject")),
		onAbort: optional(Type.Enum(["withdraw", "keep"])),
	};
	const draft = Type.Union([
		Type.Object({ ...user, content: input, entry: optional(body) }),
		Type.Object({ ...user, content: optional(input), entry: body }),
		Type.Object({
			...common,
			type: Type.Literal("write"),
			entry: body,
			expectedHead: optional(Type.Union([id, Type.Null()])),
			summaryTail: optional(id),
		}),
		Type.Object({ ...common, type: Type.Literal("continue") }),
	]);
	const settlement = Type.Union([
		Type.Object({ status: Type.Literal("done"), answerEntryId: optional(id), entryId: optional(id) }),
		Type.Object({
			status: Type.Literal("unanswered"),
			reason: Type.Enum([
				"aborted",
				"failed",
				"reset",
				"stale",
				"turn_limit",
				"no_model",
				"nothing_to_answer",
				"interrupted",
			]),
			error: optional(text),
		}),
	]);
	const submission = Type.Object({
		id,
		conversationId: id,
		type: Type.Enum(["input", "write", "continue"]),
		requestId: optional(text),
		delivery: optional(delivery),
		draft,
		status: Type.Enum(["queued", "placed", "done", "unanswered"]),
		createdAt: Type.Number(),
		entryId: optional(id),
		runId: optional(text),
		settlement: optional(settlement),
	});
	const next = Type.Object({ runId: text, submission, entry: optional(entry), entries: optional(entries) });
	return {
		draft,
		submission,
		drain: Type.Object({
			placed: Type.Array(submission),
			entries,
			stale: Type.Array(submission),
			reset: Type.Boolean(),
		}),
		settle: Type.Object({
			settled: Type.Array(submission),
			retainedActiveRun: optional(Type.Literal(true)),
			continued: optional(Type.Literal(true)),
			appendedEntries: optional(entries),
			nextRun: optional(next),
		}),
	};
}
let schemas: ReturnType<typeof buildSchemas> | undefined;
function records() {
	schemas ??= buildSchemas();
	return schemas;
}

export function checkSubmissionDraft(value: unknown): void {
	if (!Check(records().draft, value))
		throw new TypeError("Invalid submission draft. Check the delivery options and the input content or entry.");
}

type DecodedSubmission = Static<ReturnType<typeof buildSchemas>["submission"]>;
function consistent(row: DecodedSubmission) {
	if (row.type !== row.draft.type) return false;
	return row.status === "done" || row.status === "unanswered"
		? row.settlement?.status === row.status
		: row.settlement === undefined;
}
function settled(row: DecodedSubmission) {
	return row.settlement !== undefined && consistent(row);
}
function isSubmission(value: unknown): value is SubmissionRecord {
	return Check(records().submission, value) && consistent(value);
}

/** Reject contradictory draft types and terminal statuses before resuming a submission. */
export function readSubmission(value: unknown): SubmissionRecord {
	if (!isSubmission(value)) throw new TypeError("Invalid submission record");
	return value;
}

function isDrain(value: unknown): value is DrainBoundaryResult {
	if (!Check(records().drain, value)) return false;
	return (
		value.placed.every(
			(row) =>
				consistent(row) &&
				((row.type === "write" && row.status === "done") || (row.type === "input" && row.status === "placed")),
		) &&
		value.stale.every(
			(row) =>
				row.type === "write" &&
				consistent(row) &&
				row.settlement?.status === "unanswered" &&
				row.settlement.reason === "stale",
		)
	);
}

/** Check queue results before returning a previous boundary from the retry cache. */
export function parseDrainResult(text: string): DrainBoundaryResult {
	const value = parseJson(text);
	if (!isDrain(value)) throw new TypeError("Invalid cached queue result");
	return value;
}

function isSettlement(value: unknown): value is SettleRunResult {
	if (!Check(records().settle, value)) return false;
	const next = value.nextRun?.submission;
	return (!next || consistent(next)) && value.settled.every(settled);
}

/** Check a saved completion before reusing it for an idempotent retry. */
export function parseSettleResult(text: string): SettleRunResult {
	const value = parseJson(text);
	if (!isSettlement(value)) throw new TypeError("Invalid cached settlement");
	return value;
}
