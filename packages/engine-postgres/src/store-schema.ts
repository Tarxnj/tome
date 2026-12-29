import type { PostgresMigration } from "./database.ts";

export function postgresEngineMigrations(p: string): readonly PostgresMigration[] {
	return [
		{
			version: 1,
			statements: [
				`CREATE TABLE IF NOT EXISTS ${p}runs (
					run_id TEXT PRIMARY KEY,
					workflow TEXT NOT NULL,
					version INTEGER NOT NULL DEFAULT 1,
					concurrency_key TEXT,
					concurrency_acquired INTEGER NOT NULL DEFAULT 0,
					status TEXT NOT NULL,
					input_json TEXT NOT NULL,
					output_json TEXT,
					error_json TEXT,
					trace_json TEXT,
					parent_run_id TEXT,
					parent_close_policy TEXT,
					supervision TEXT,
					completion_json TEXT,
					signal_schemas_json TEXT,
					lease_owner TEXT,
					lease_expires_at BIGINT,
					lease_epoch INTEGER NOT NULL DEFAULT 0,
					reclaim_count INTEGER NOT NULL DEFAULT 0,
					heartbeat_json TEXT,
					wake_at BIGINT,
					waiting_signals_json TEXT,
					cancel_requested INTEGER NOT NULL DEFAULT 0,
					cancel_reason TEXT,
					created_at BIGINT NOT NULL,
					updated_at BIGINT NOT NULL,
					settled_at BIGINT
				)`,
				`CREATE INDEX IF NOT EXISTS ${p}runs_sched ON ${p}runs (status, wake_at, created_at)`,
				`CREATE INDEX IF NOT EXISTS ${p}runs_concurrency ON ${p}runs (concurrency_key, status)`,
				`CREATE INDEX IF NOT EXISTS ${p}runs_key_owner ON ${p}runs (concurrency_key, concurrency_acquired)`,
				`CREATE INDEX IF NOT EXISTS ${p}runs_parent ON ${p}runs (parent_run_id)`,
				`CREATE TABLE IF NOT EXISTS ${p}journal (
					run_id TEXT NOT NULL,
					step_key TEXT NOT NULL,
					kind TEXT NOT NULL,
					activity TEXT,
					status TEXT NOT NULL,
					value_json TEXT NOT NULL,
					created_at BIGINT NOT NULL,
					PRIMARY KEY (run_id, step_key)
				)`,
				`CREATE TABLE IF NOT EXISTS ${p}signals (
					run_id TEXT NOT NULL,
					signal TEXT NOT NULL,
					key TEXT NOT NULL,
					payload_json TEXT NOT NULL,
					validated INTEGER NOT NULL DEFAULT 0,
					consumed INTEGER NOT NULL DEFAULT 0,
					consumed_by TEXT,
					created_at BIGINT NOT NULL,
					PRIMARY KEY (run_id, signal, key)
				)`,
				`CREATE TABLE IF NOT EXISTS ${p}signal_waits (
					run_id TEXT NOT NULL,
					signal TEXT NOT NULL,
					key TEXT NOT NULL,
					step_key TEXT NOT NULL,
					deadline_ms BIGINT,
					PRIMARY KEY (run_id, signal, key, step_key)
				)`,
				`CREATE TABLE IF NOT EXISTS ${p}waiters (
					target_run_id TEXT NOT NULL,
					waiter_run_id TEXT NOT NULL,
					step_key TEXT NOT NULL,
					PRIMARY KEY (target_run_id, waiter_run_id, step_key)
				)`,
				`CREATE TABLE IF NOT EXISTS ${p}step_attempts (
					run_id TEXT NOT NULL,
					step_key TEXT NOT NULL,
					attempts INTEGER NOT NULL DEFAULT 0,
					last_error_json TEXT,
					next_retry_at BIGINT,
					PRIMARY KEY (run_id, step_key)
				)`,
				`CREATE TABLE IF NOT EXISTS ${p}schedules (
					schedule_id TEXT PRIMARY KEY,
					spec_json TEXT NOT NULL,
					workflow TEXT NOT NULL,
					version INTEGER,
					input_json TEXT NOT NULL,
					concurrency_key TEXT,
					overlap TEXT NOT NULL,
					misfire TEXT NOT NULL,
					paused INTEGER NOT NULL DEFAULT 0,
					next_run_at BIGINT,
					last_run_at BIGINT,
					last_run_id TEXT,
					run_count INTEGER NOT NULL DEFAULT 0,
					max_runs INTEGER,
					metadata_json TEXT,
					created_at BIGINT NOT NULL,
					updated_at BIGINT NOT NULL
				)`,
				`CREATE INDEX IF NOT EXISTS ${p}schedules_due ON ${p}schedules (paused, next_run_at)`,
			],
		},
		{
			version: 2,
			statements: [
				`ALTER TABLE ${p}runs ADD COLUMN definition_revision TEXT`,
				`ALTER TABLE ${p}runs ADD COLUMN waiting_activities_json TEXT`,
			],
		},
		{
			version: 3,
			statements: [
				`ALTER TABLE ${p}runs ALTER COLUMN version TYPE BIGINT`,
				`ALTER TABLE ${p}schedules
					ALTER COLUMN version TYPE BIGINT,
					ALTER COLUMN run_count TYPE BIGINT,
					ALTER COLUMN max_runs TYPE BIGINT`,
			],
		},
		{
			version: 4,
			statements: [
				`CREATE TABLE ${p}run_sessions (name TEXT PRIMARY KEY, token TEXT NOT NULL)`,
				`ALTER TABLE ${p}runs ADD COLUMN session_name TEXT`,
				`CREATE INDEX ${p}runs_session ON ${p}runs (session_name, run_id)
				 WHERE session_name IS NOT NULL AND status IN ('queued','running','suspended','completing')`,
			],
		},
	];
}

export function postgresStoreMigrations(p: string): readonly PostgresMigration[] {
	return [
		{
			version: 1,
			statements: [
				`CREATE TABLE IF NOT EXISTS ${p}counters (
					name TEXT PRIMARY KEY,
					value BIGINT NOT NULL
				)`,
				`CREATE TABLE IF NOT EXISTS ${p}conversations (
					id BIGINT PRIMARY KEY,
					parent_id BIGINT,
					fork_at_entry_id BIGINT,
					created_at BIGINT NOT NULL,
					metadata_json TEXT,
					active_run_json TEXT
				)`,
				`CREATE TABLE IF NOT EXISTS ${p}entries (
					id BIGINT PRIMARY KEY,
					conversation_id BIGINT NOT NULL,
					seq BIGINT NOT NULL,
					kind TEXT NOT NULL,
					timestamp BIGINT NOT NULL,
					data_json TEXT,
					model_json TEXT,
					head BIGINT,
					edits_json TEXT
				)`,
				`CREATE INDEX IF NOT EXISTS ${p}entries_conv_id ON ${p}entries (conversation_id, id)`,
				`CREATE INDEX IF NOT EXISTS ${p}entries_conv_head ON ${p}entries (conversation_id, head, id)`,
				`CREATE TABLE IF NOT EXISTS ${p}submissions (
					id BIGINT PRIMARY KEY,
					conversation_id BIGINT NOT NULL,
					type TEXT NOT NULL,
					request_id TEXT,
					delivery TEXT,
					draft_json TEXT NOT NULL,
					status TEXT NOT NULL,
					created_at BIGINT NOT NULL,
					entry_id BIGINT,
					run_id TEXT,
					settlement_json TEXT
				)`,
				`CREATE UNIQUE INDEX IF NOT EXISTS ${p}submissions_req ON ${p}submissions (conversation_id, request_id) WHERE request_id IS NOT NULL`,
				`CREATE INDEX IF NOT EXISTS ${p}submissions_conv_status ON ${p}submissions (conversation_id, status, id)`,
				`CREATE TABLE IF NOT EXISTS ${p}state (
					conversation_id BIGINT NOT NULL,
					namespace TEXT NOT NULL,
					seq BIGINT NOT NULL,
					fork_policy TEXT NOT NULL,
					value_json TEXT NOT NULL,
					PRIMARY KEY (conversation_id, namespace, seq)
				)`,
				`CREATE TABLE IF NOT EXISTS ${p}usage (
					conversation_id BIGINT NOT NULL,
					bucket TEXT NOT NULL,
					key TEXT NOT NULL,
					usage_json TEXT NOT NULL,
					PRIMARY KEY (conversation_id, bucket, key)
				)`,
				`CREATE TABLE IF NOT EXISTS ${p}memos (
					scope_key TEXT PRIMARY KEY,
					value_json TEXT NOT NULL
				)`,
				`CREATE TABLE IF NOT EXISTS ${p}signals (
					run_id TEXT NOT NULL,
					signal TEXT NOT NULL,
					key TEXT NOT NULL,
					payload_json TEXT NOT NULL,
					consumed INTEGER NOT NULL DEFAULT 0,
					consumed_by TEXT,
					PRIMARY KEY (run_id, signal, key)
				)`,
				`CREATE TABLE IF NOT EXISTS ${p}idempotency (
					scope TEXT NOT NULL,
					idempotency_key TEXT NOT NULL,
					result_json TEXT NOT NULL,
					PRIMARY KEY (scope, idempotency_key)
				)`,
				`CREATE TABLE IF NOT EXISTS ${p}progress (
					conversation_id BIGINT NOT NULL,
					run_id TEXT NOT NULL,
					progress_key TEXT NOT NULL,
					payload_json TEXT NOT NULL,
					updated_at BIGINT NOT NULL,
					PRIMARY KEY (conversation_id, run_id, progress_key)
				)`,
				`CREATE INDEX IF NOT EXISTS ${p}progress_conv_run ON ${p}progress (conversation_id, run_id, updated_at)`,
			],
		},
		{
			version: 2,
			statements: [
				`ALTER TABLE ${p}memos ADD COLUMN IF NOT EXISTS created_at BIGINT NOT NULL DEFAULT (FLOOR(EXTRACT(EPOCH FROM clock_timestamp()) * 1000))::BIGINT`,
				`ALTER TABLE ${p}idempotency ADD COLUMN IF NOT EXISTS created_at BIGINT NOT NULL DEFAULT (FLOOR(EXTRACT(EPOCH FROM clock_timestamp()) * 1000))::BIGINT`,
				`CREATE INDEX IF NOT EXISTS ${p}memos_created ON ${p}memos (created_at)`,
				`CREATE INDEX IF NOT EXISTS ${p}idempotency_created ON ${p}idempotency (created_at)`,
			],
		},
		{
			version: 3,
			statements: [
				`ALTER TABLE ${p}conversations ADD COLUMN owner_run_id TEXT`,
				`CREATE INDEX ${p}conversations_owner ON ${p}conversations (owner_run_id, id) WHERE owner_run_id IS NOT NULL`,
			],
		},
		{
			version: 4,
			statements: [
				`CREATE TABLE ${p}documents (
                document_key TEXT NOT NULL, seq BIGINT NOT NULL, scope_kind TEXT NOT NULL,
                scope_id TEXT NOT NULL, record_json TEXT NOT NULL, PRIMARY KEY(document_key,seq)
            )`,
				`CREATE INDEX ${p}documents_scope ON ${p}documents (scope_kind,scope_id,seq)`,
				`CREATE TABLE ${p}document_tasks (run_id TEXT PRIMARY KEY, retired BOOLEAN NOT NULL)`,
			],
		},
		{
			version: 5,
			statements: [
				`CREATE INDEX ${p}documents_page ON ${p}documents (
					scope_kind, scope_id, (document_key::json->>2), ((document_key::json->>3) COLLATE "C")
				)`,
			],
		},
	];
}
