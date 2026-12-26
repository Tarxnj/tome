import type { Message, StopReason } from "@tome/ai";
import { UsageSchema, ModelThinkingLevelSchema } from "@tome/ai/providers/model-schema";
import type {
	EntryRecord,
	StreamProgressPayload,
	StreamProgressRecord,
} from "../conversations/conversation-records.ts";
import { cloneJson, parseJson, isJsonValue } from "@tome/spine/json";
import { Type, type TSchema } from "typebox";
import { Check } from "typebox/value";
import type { ConversationId } from "../conversations/record-ids.ts";
import { validateProgressAddress } from "./record-validation.ts";
import type { ArchivedConversation } from "./archive.ts";

// Validate the original objects in place. Recreating fields in a different order changes the archive checksum.
function buildSchemas() {
	const text = Type.String();
	const number = Type.Number();
	const id = Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER });
	const object = Type.Record(text, Type.Unknown());
	const optional = Type.Optional;
	const textBlock = Type.Object({ type: Type.Literal("text"), text, textSignature: optional(text) });
	const media = Type.Array(
		Type.Union([textBlock, Type.Object({ type: Type.Literal("image"), data: text, mimeType: text })]),
	);
	const thought = Type.Object({
		type: Type.Literal("thinking"),
		thinking: text,
		thinkingSignature: optional(text),
		redacted: optional(Type.Boolean()),
	});
	const call = Type.Object({
		type: Type.Literal("toolCall"),
		id: text,
		name: text,
		arguments: object,
		thoughtSignature: optional(text),
		namespace: optional(text),
		argumentsError: optional(text),
	});
	const nested = Type.Object({
		id: text,
		name: text,
		arguments: optional(object),
		argumentsBytes: optional(number),
		status: Type.Enum(["ok", "error", "unfinished"]),
		durationMs: optional(number),
		error: optional(text),
	});
	const sampling = Type.Union([
		Type.Literal(false),
		Type.Object({ type: Type.Literal("json_schema"), strict: Type.Enum(["prefer", "require"]) }),
		Type.Object({ type: Type.Literal("grammar"), variants: Type.Record(text, text) }),
	]);
	const tool = Type.Object({
		name: text,
		description: text,
		parameters: object,
		constrainedSampling: optional(sampling),
	});
	const diagnostic = Type.Object({
		type: text,
		timestamp: number,
		details: optional(object),
		error: optional(
			Type.Object({
				name: optional(text),
				message: text,
				stack: optional(text),
				code: optional(Type.Union([text, number])),
			}),
		),
	});
	const deferred = Type.Object({
		provider: text,
		modelId: text,
		api: text,
		id: text,
		expiresAt: optional(number),
		pollAfterMs: optional(number),
		data: optional(Type.Unknown()),
	});
	const stops = [
		"pending",
		"stop",
		"length",
		"toolUse",
		"error",
		"aborted",
		"deferred",
	] as const satisfies readonly StopReason[];
	const roles = {
		user: Type.Object({ role: Type.Literal("user"), timestamp: number, content: Type.Union([text, media]) }),
		system: Type.Object({
			role: Type.Literal("system"),
			timestamp: number,
			content: Type.Union([text, Type.Array(textBlock)]),
			sections: optional(Type.Record(text, Type.Union([text, Type.Null()]))),
			toolsAdded: optional(Type.Array(tool)),
			toolsRemoved: optional(Type.Array(Type.Object({ name: text }))),
		}),
		assistant: Type.Object({
			role: Type.Literal("assistant"),
			timestamp: number,
			content: Type.Array(Type.Union([textBlock, thought, call])),
			api: text,
			provider: text,
			model: text,
			usage: UsageSchema,
			stopReason: Type.Enum(stops),
			responseModel: optional(text),
			responseId: optional(text),
			providerThinkingLevel: optional(text),
			thinkingLevel: optional(ModelThinkingLevelSchema),
			diagnostics: optional(Type.Array(diagnostic)),
			deferred: optional(deferred),
			errorMessage: optional(text),
			rawStopReason: optional(text),
			endTurn: optional(Type.Boolean()),
			durationMs: optional(number),
		}),
		toolResult: Type.Object({
			role: Type.Literal("toolResult"),
			timestamp: number,
			toolCallId: text,
			toolName: text,
			content: media,
			usage: optional(UsageSchema),
			nestedCalls: optional(Type.Object({ complete: Type.Boolean(), calls: Type.Array(nested) })),
			isError: Type.Boolean(),
			durationMs: optional(number),
		}),
	} satisfies Record<Message["role"], TSchema>;
	const messages = Type.Array(Type.Union(Object.values(roles)));
	const edit = Type.Union([
		Type.Object({ target: id, action: Type.Literal("omit") }),
		Type.Object({ target: id, action: Type.Literal("replace"), messages }),
	]);
	const edits = Type.Array(edit);
	const timestamp = Type.Integer({ minimum: Number.MIN_SAFE_INTEGER, maximum: Number.MAX_SAFE_INTEGER });
	const entry = Type.Object({
		id,
		conversationId: id,
		seq: id,
		kind: text,
		timestamp,
		head: optional(id),
		model: optional(messages),
		edits: optional(edits),
	});
	const totals = Type.Record(text, UsageSchema);
	const archive = Type.Object({
		conversation: Type.Object({
			id,
			createdAt: timestamp,
			parentId: optional(id),
			forkAtEntryId: optional(id),
			metadata: optional(object),
			ownerRunId: optional(text),
		}),
		entries: Type.Array(entry),
		state: Type.Array(Type.Object({ namespace: text, value: Type.Unknown() })),
		usage: Type.Object({ models: totals, tools: totals }),
	});
	const toolDiagnostics = Type.Array(
		Type.Object({ severity: Type.Enum(["info", "warn", "error"]), message: text, code: optional(text) }),
	);
	const progress = Type.Union([
		Type.Object({ kind: Type.Literal("model"), stepKey: text, attempt: id, message: roles.assistant }),
		Type.Object({
			kind: Type.Literal("tool"),
			stepKey: text,
			callId: text,
			parentCallId: optional(text),
			parentRunId: optional(text),
			conversationRunId: optional(text),
			emitProgress: optional(Type.Boolean()),
			toolName: text,
			output: text,
			droppedBytes: id,
			droppedLines: id,
			diagnostics: optional(toolDiagnostics),
		}),
	]);
	return {
		archive,
		entries: archive.properties.entries,
		entry,
		progress,
		media,
		toolDiagnostics,
		edits,
		messages,
		input: roles.user.properties.content,
		id,
	};
}

let schemas: ReturnType<typeof buildSchemas> | undefined;
export function historySchemas() {
	schemas ??= buildSchemas();
	return schemas;
}

export function isArchivedConversation(value: unknown): value is ArchivedConversation {
	const schema = historySchemas().archive;
	if (!isJsonValue(value) || !Check(schema, value)) return false;
	const { conversation, entries } = value;
	return (
		(conversation.parentId === undefined) === (conversation.forkAtEntryId === undefined) &&
		entries.every((entry) => entry.conversationId === conversation.id)
	);
}

function isHistory(value: unknown): value is EntryRecord[] {
	return Check(historySchemas().entries, value);
}

/** Decode the exact entries returned by an earlier idempotent append. */
export function parseAppendedEntries(text: string): EntryRecord[] {
	const value = parseJson(text);
	if (!isHistory(value)) throw new TypeError("Invalid cached entries");
	return value;
}

function isMessages(value: unknown): value is Message[] {
	return Check(historySchemas().messages, value);
}

/** Check all message blocks before placing an entry back in the model context. */
export function parseEntryMessages(text: string): Message[] {
	const value = parseJson(text);
	if (!isMessages(value)) throw new TypeError("Invalid entry messages");
	return value;
}

function isEdits(value: unknown): value is NonNullable<EntryRecord["edits"]> {
	return Check(historySchemas().edits, value);
}

/** Validate replacement messages and the IDs of the entries they target. */
export function parseEntryEdits(text: string): NonNullable<EntryRecord["edits"]> {
	const value = parseJson(text);
	if (!isEdits(value)) throw new TypeError("Invalid entry edits");
	return value;
}

function isProgress(value: unknown): value is StreamProgressPayload {
	return Check(historySchemas().progress, value);
}

function checkedProgress(value: unknown): StreamProgressPayload {
	if (!isProgress(value)) throw new TypeError("Invalid stream progress");
	return value;
}

/** Read a saved snapshot of a model response or tool output. */
export function parseProgress(text: string): StreamProgressPayload {
	return checkedProgress(parseJson(text));
}

/** Detach a draft and check it against the stored record format before replacing the last readable snapshot. */
export function snapshotProgress(
	conversationId: ConversationId,
	runId: string,
	key: string,
	payload: StreamProgressPayload,
	updatedAt = Date.now(),
): StreamProgressRecord {
	validateProgressAddress(runId, key);
	if (!Number.isSafeInteger(updatedAt)) throw new TypeError("Progress timestamp must be a safe integer");
	return { conversationId, runId, key, payload: checkedProgress(cloneJson(payload)), updatedAt };
}
