import { parseEntryMessages, parseEntryEdits, parseProgress } from "../history-validation.ts";
import { readSubmission } from "../submission-validation.ts";
import { parseJson } from "@tome/spine/json";
import { copyMetadata } from "../record-validation.ts";
import type { SqliteMigration } from "@tome/spine/sqlite";
import {
	conversationId as parseConversationId,
	entryId as parseEntryId,
	submissionId as parseSubmissionId,
} from "../../conversations/record-ids.ts";
import type {
	ConversationRecord,
	EntryRecord,
	StreamProgressRecord,
	SubmissionRecord,
} from "../../conversations/conversation-records.ts";

export function sqliteStoreMigrations(p: string): readonly SqliteMigration[] {
	return [
		{
			version: 1,
			statements: [
				`CREATE TABLE IF NOT EXISTS ${p}counters (
					name TEXT PRIMARY KEY,
					value INTEGER NOT NULL
				) STRICT`,
				`CREATE TABLE IF NOT EXISTS ${p}conversations (
					id INTEGER PRIMARY KEY,
					parent_id INTEGER,
					fork_at_entry_id INTEGER,
					created_at INTEGER NOT NULL,
					metadata_json TEXT,
					active_run_json TEXT
				) STRICT`,
				`CREATE TABLE IF NOT EXISTS ${p}entries (
					id INTEGER PRIMARY KEY,
					conversation_id INTEGER NOT NULL,
					seq INTEGER NOT NULL,
					kind TEXT NOT NULL,
					timestamp INTEGER NOT NULL,
					data_json TEXT,
					model_json TEXT,
					head INTEGER,
					edits_json TEXT
				) STRICT`,
				`CREATE INDEX IF NOT EXISTS ${p}entries_conv_id ON ${p}entries (conversation_id, id)`,
				`CREATE INDEX IF NOT EXISTS ${p}entries_conv_head ON ${p}entries (conversation_id, head, id)`,
				`CREATE TABLE IF NOT EXISTS ${p}submissions (
					id INTEGER PRIMARY KEY,
					conversation_id INTEGER NOT NULL,
					type TEXT NOT NULL,
					request_id TEXT,
					delivery TEXT,
					draft_json TEXT NOT NULL,
					status TEXT NOT NULL,
					created_at INTEGER NOT NULL,
					entry_id INTEGER,
					run_id TEXT,
					settlement_json TEXT
				) STRICT`,
				`CREATE UNIQUE INDEX IF NOT EXISTS ${p}submissions_req ON ${p}submissions (conversation_id, request_id) WHERE request_id IS NOT NULL`,
				`CREATE INDEX IF NOT EXISTS ${p}submissions_conv_status ON ${p}submissions (conversation_id, status, id)`,
				`CREATE TABLE IF NOT EXISTS ${p}state (
					conversation_id INTEGER NOT NULL,
					namespace TEXT NOT NULL,
					seq INTEGER NOT NULL,
					fork_policy TEXT NOT NULL,
					value_json TEXT NOT NULL,
					PRIMARY KEY (conversation_id, namespace, seq)
				) STRICT`,
				`CREATE TABLE IF NOT EXISTS ${p}usage (
					conversation_id INTEGER NOT NULL,
					bucket TEXT NOT NULL,
					key TEXT NOT NULL,
					usage_json TEXT NOT NULL,
					PRIMARY KEY (conversation_id, bucket, key)
				) STRICT`,
				`CREATE TABLE IF NOT EXISTS ${p}memos (
					scope_key TEXT PRIMARY KEY,
					value_json TEXT NOT NULL
				) STRICT`,
				`CREATE TABLE IF NOT EXISTS ${p}signals (
					run_id TEXT NOT NULL,
					signal TEXT NOT NULL,
					key TEXT NOT NULL,
					payload_json TEXT NOT NULL,
					consumed INTEGER NOT NULL DEFAULT 0,
					consumed_by TEXT,
					PRIMARY KEY (run_id, signal, key)
				) STRICT`,
				`CREATE TABLE IF NOT EXISTS ${p}idempotency (
					scope TEXT NOT NULL,
					idempotency_key TEXT NOT NULL,
					result_json TEXT NOT NULL,
					PRIMARY KEY (scope, idempotency_key)
				) STRICT`,
			],
		},
		{
			version: 2,
			statements: [
				`UPDATE ${p}conversations AS c
				 SET active_run_json = json_set(c.active_run_json, '$.pendingDispatch', json_object(
					'parentRunId', json_extract(i.result_json, '$.settled[0].runId')
				 ))
				 FROM ${p}idempotency AS i
				 WHERE c.active_run_json IS NOT NULL
				   AND json_type(c.active_run_json, '$.pendingDispatch') IS NULL
				   AND i.scope = 'settle:' || c.id
				   AND json_extract(i.result_json, '$.nextRun.runId') = json_extract(c.active_run_json, '$.runId')
				   AND json_type(i.result_json, '$.settled[0].runId') = 'text'`,
			],
		},
		{
			version: 3,
			statements: [
				`CREATE TABLE IF NOT EXISTS ${p}documents (
					scope_kind TEXT NOT NULL, scope_id TEXT NOT NULL,
					name TEXT NOT NULL, doc_key TEXT NOT NULL, seq INTEGER NOT NULL,
					incarnation INTEGER NOT NULL, version INTEGER NOT NULL,
					history TEXT NOT NULL, fork_policy TEXT NOT NULL,
					retired INTEGER NOT NULL, value_json TEXT NOT NULL,
					PRIMARY KEY (scope_kind, scope_id, name, doc_key, seq)
				) STRICT`,
				`CREATE TABLE IF NOT EXISTS ${p}document_task_scopes (
					run_id TEXT PRIMARY KEY, retired INTEGER NOT NULL
				) STRICT`,
			],
		},
		{
			version: 4,
			statements: [
				`CREATE TABLE IF NOT EXISTS ${p}progress (
					conversation_id INTEGER NOT NULL,
					run_id TEXT NOT NULL,
					progress_key TEXT NOT NULL,
					payload_json TEXT NOT NULL,
					updated_at INTEGER NOT NULL,
					PRIMARY KEY (conversation_id, run_id, progress_key)
				) STRICT`,
				`CREATE INDEX IF NOT EXISTS ${p}progress_conv_run ON ${p}progress (conversation_id, run_id, updated_at)`,
			],
		},
		{
			version: 5,
			statements: [
				`ALTER TABLE ${p}conversations ADD COLUMN owner_run_id TEXT`,
				`CREATE INDEX ${p}conversations_owner ON ${p}conversations (owner_run_id, id) WHERE owner_run_id IS NOT NULL`,
			],
		},
		{
			version: 6,
			statements: [
				`CREATE INDEX ${p}conversations_active ON ${p}conversations (id) WHERE active_run_json IS NOT NULL`,
			],
		},
	];
}

export type ConvRow = {
	id: number;
	owner_run_id: string | null;
	parent_id: number | null;
	fork_at_entry_id: number | null;
	created_at: number;
	metadata_json: string | null;
	active_run_json: string | null;
};

export type EntryRow = {
	id: number;
	conversation_id: number;
	seq: number;
	kind: string;
	timestamp: number;
	data_json: string | null;
	model_json: string | null;
	head: number | null;
	edits_json: string | null;
};

export type SubmissionRow = {
	id: number;
	conversation_id: number;
	type: string;
	request_id: string | null;
	delivery: string | null;
	draft_json: string;
	status: string;
	created_at: number;
	entry_id: number | null;
	run_id: string | null;
	settlement_json: string | null;
};

export function decodeConversation(row: ConvRow): ConversationRecord {
	return {
		id: parseConversationId(row.id),
		...(row.owner_run_id == null ? {} : { ownerRunId: row.owner_run_id }),
		...(row.parent_id === null ? {} : { parentId: parseConversationId(row.parent_id) }),
		...(row.fork_at_entry_id === null ? {} : { forkAtEntryId: parseEntryId(row.fork_at_entry_id) }),
		createdAt: row.created_at,
		...(row.metadata_json === null ? {} : { metadata: copyMetadata(parseJson(row.metadata_json)) }),
	};
}

export function decodeEntry(row: EntryRow): EntryRecord {
	return {
		id: parseEntryId(row.id),
		conversationId: parseConversationId(row.conversation_id),
		seq: row.seq,
		kind: row.kind,
		timestamp: row.timestamp,
		...(row.data_json === null ? {} : { data: parseJson(row.data_json) }),
		...(row.model_json === null ? {} : { model: parseEntryMessages(row.model_json) }),
		...(row.head === null ? {} : { head: parseEntryId(row.head) }),
		...(row.edits_json === null ? {} : { edits: parseEntryEdits(row.edits_json) }),
	};
}

export type ProgressRow = {
	conversation_id: number;
	run_id: string;
	progress_key: string;
	payload_json: string;
	updated_at: number;
};

export function decodeProgress(row: ProgressRow): StreamProgressRecord {
	return {
		conversationId: parseConversationId(row.conversation_id),
		runId: row.run_id,
		key: row.progress_key,
		payload: parseProgress(row.payload_json),
		updatedAt: row.updated_at,
	};
}

export function decodeSubmission(row: SubmissionRow): SubmissionRecord {
	return readSubmission({
		id: parseSubmissionId(row.id),
		conversationId: parseConversationId(row.conversation_id),
		type: row.type,
		...(row.request_id === null ? {} : { requestId: row.request_id }),
		...(row.delivery === null ? {} : { delivery: row.delivery }),
		draft: parseJson(row.draft_json),
		status: row.status,
		createdAt: row.created_at,
		...(row.entry_id === null ? {} : { entryId: parseEntryId(row.entry_id) }),
		...(row.run_id === null ? {} : { runId: row.run_id }),
		...(row.settlement_json === null ? {} : { settlement: parseJson(row.settlement_json) }),
	});
}
