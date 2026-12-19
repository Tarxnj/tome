import { parseEntryMessages, parseEntryEdits, parseProgress } from "@tome/agent/store/records";
import { readSubmission } from "@tome/agent/store/records";
import { parseJson } from "@tome/core/json";
import { copyMetadata } from "@tome/agent/store/records";
import {
	conversationId as parseConversationId,
	entryId as parseEntryId,
	submissionId as parseSubmissionId,
	type ConversationRecord,
	type EntryRecord,
	type SubmissionRecord,
	type StreamProgressRecord,
} from "@tome/agent";
import { toNumber, toNullableNumber } from "./database.ts";

export type PgConversationRow = {
	id: number | string;
	owner_run_id: string | null;
	parent_id: number | string | null;
	fork_at_entry_id: number | string | null;
	created_at: number | string;
	metadata_json: string | null;
	active_run_json: string | null;
};

export type PgEntryRow = {
	id: number | string;
	conversation_id: number | string;
	seq: number | string;
	kind: string;
	timestamp: number | string;
	data_json: string | null;
	model_json: string | null;
	head: number | string | null;
	edits_json: string | null;
};

export type PgSubmissionRow = {
	id: number | string;
	conversation_id: number | string;
	type: string;
	request_id: string | null;
	delivery: string | null;
	draft_json: string;
	status: string;
	created_at: number | string;
	entry_id: number | string | null;
	run_id: string | null;
	settlement_json: string | null;
};

export type PgStateRow = {
	conversation_id: number | string;
	namespace: string;
	seq: number | string;
	fork_policy: string;
	value_json: string;
};

export type PgProgressRow = {
	conversation_id: number | string;
	run_id: string;
	progress_key: string;
	payload_json: string;
	updated_at: number | string;
};

export function decodeConversation(row: PgConversationRow): ConversationRecord {
	const parentId = toNullableNumber(row.parent_id);
	const forkAtEntryId = toNullableNumber(row.fork_at_entry_id);
	return {
		id: parseConversationId(toNumber(row.id)),
		...(row.owner_run_id == null ? {} : { ownerRunId: row.owner_run_id }),
		...(parentId === null ? {} : { parentId: parseConversationId(parentId) }),
		...(forkAtEntryId === null ? {} : { forkAtEntryId: parseEntryId(forkAtEntryId) }),
		createdAt: toNumber(row.created_at),
		...(row.metadata_json === null ? {} : { metadata: copyMetadata(parseJson(row.metadata_json)) }),
	};
}

export function decodeEntry(row: PgEntryRow): EntryRecord {
	const head = toNullableNumber(row.head);
	return {
		id: parseEntryId(toNumber(row.id)),
		conversationId: parseConversationId(toNumber(row.conversation_id)),
		seq: toNumber(row.seq),
		kind: row.kind,
		timestamp: toNumber(row.timestamp),
		...(row.data_json === null ? {} : { data: parseJson(row.data_json) }),
		...(row.model_json === null ? {} : { model: parseEntryMessages(row.model_json) }),
		...(head === null ? {} : { head: parseEntryId(head) }),
		...(row.edits_json === null ? {} : { edits: parseEntryEdits(row.edits_json) }),
	};
}

export function decodeSubmission(row: PgSubmissionRow): SubmissionRecord {
	const entryId = toNullableNumber(row.entry_id);
	return readSubmission({
		id: parseSubmissionId(toNumber(row.id)),
		conversationId: parseConversationId(toNumber(row.conversation_id)),
		type: row.type,
		...(row.request_id === null ? {} : { requestId: row.request_id }),
		...(row.delivery === null ? {} : { delivery: row.delivery }),
		draft: parseJson(row.draft_json),
		status: row.status,
		createdAt: toNumber(row.created_at),
		...(entryId === null ? {} : { entryId: parseEntryId(entryId) }),
		...(row.run_id === null ? {} : { runId: row.run_id }),
		...(row.settlement_json === null ? {} : { settlement: parseJson(row.settlement_json) }),
	});
}

export function decodeProgress(row: PgProgressRow): StreamProgressRecord {
	return {
		conversationId: parseConversationId(toNumber(row.conversation_id)),
		runId: row.run_id,
		key: row.progress_key,
		payload: parseProgress(row.payload_json),
		updatedAt: toNumber(row.updated_at),
	};
}
