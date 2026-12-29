import type { SqliteMigration } from "@tome/kit/sqlite";

export function engineMigrations(p: string): readonly SqliteMigration[] {
	return [
		{
			version: 1,
			statements: [
				`CREATE TABLE IF NOT EXISTS ${p}runs (
					run_id TEXT PRIMARY KEY,
					workflow TEXT NOT NULL,
					version INTEGER NOT NULL DEFAULT 1,
					concurrency_key TEXT,
					status TEXT NOT NULL,
					input_json TEXT NOT NULL,
					output_json TEXT,
					error_json TEXT,
					trace_json TEXT,
					parent_run_id TEXT,
					parent_close_policy TEXT,
					lease_owner TEXT,
					lease_expires_at INTEGER,
					lease_epoch INTEGER NOT NULL DEFAULT 0,
					heartbeat_json TEXT,
					wake_at INTEGER,
					waiting_signals_json TEXT,
					cancel_requested INTEGER NOT NULL DEFAULT 0,
					cancel_reason TEXT,
					created_at INTEGER NOT NULL,
					updated_at INTEGER NOT NULL,
					settled_at INTEGER
				) STRICT`,
				`CREATE INDEX IF NOT EXISTS ${p}runs_sched ON ${p}runs (status, wake_at, created_at)`,
				`CREATE INDEX IF NOT EXISTS ${p}runs_concurrency ON ${p}runs (concurrency_key, status)`,
				`CREATE INDEX IF NOT EXISTS ${p}runs_parent ON ${p}runs (parent_run_id)`,
				`CREATE TABLE IF NOT EXISTS ${p}journal (
					run_id TEXT NOT NULL,
					step_key TEXT NOT NULL,
					kind TEXT NOT NULL,
					activity TEXT,
					status TEXT NOT NULL,
					value_json TEXT NOT NULL,
					created_at INTEGER NOT NULL,
					PRIMARY KEY (run_id, step_key)
				) STRICT`,
				`CREATE TABLE IF NOT EXISTS ${p}signals (
					run_id TEXT NOT NULL,
					signal TEXT NOT NULL,
					key TEXT NOT NULL,
					payload_json TEXT NOT NULL,
					consumed INTEGER NOT NULL DEFAULT 0,
					consumed_by TEXT,
					created_at INTEGER NOT NULL,
					PRIMARY KEY (run_id, signal, key)
				) STRICT`,
				`CREATE TABLE IF NOT EXISTS ${p}waiters (
					target_run_id TEXT NOT NULL,
					waiter_run_id TEXT NOT NULL,
					step_key TEXT NOT NULL,
					PRIMARY KEY (target_run_id, waiter_run_id, step_key)
				) STRICT`,
				`CREATE TABLE IF NOT EXISTS ${p}step_attempts (
					run_id TEXT NOT NULL,
					step_key TEXT NOT NULL,
					attempts INTEGER NOT NULL DEFAULT 0,
					last_error_json TEXT,
					next_retry_at INTEGER,
					PRIMARY KEY (run_id, step_key)
				) STRICT`,
			],
		},
		{
			version: 2,
			statements: [`ALTER TABLE ${p}runs ADD COLUMN reclaim_count INTEGER NOT NULL DEFAULT 0`],
		},
		{
			version: 3,
			statements: [
				`ALTER TABLE ${p}runs ADD COLUMN concurrency_acquired INTEGER NOT NULL DEFAULT 0`,
				`UPDATE ${p}runs SET concurrency_acquired = 1 WHERE status IN ('running', 'suspended')`,
				`CREATE INDEX ${p}runs_key_owner ON ${p}runs (concurrency_key, concurrency_acquired)`,
			],
		},
		{
			version: 4,
			statements: [
				`ALTER TABLE ${p}runs ADD COLUMN supervision TEXT`,
				`ALTER TABLE ${p}runs ADD COLUMN completion_json TEXT`,
			],
		},
		{
			version: 5,
			statements: [
				`CREATE TABLE ${p}signal_waits (
					run_id TEXT NOT NULL, signal TEXT NOT NULL, key TEXT NOT NULL, step_key TEXT NOT NULL,
					deadline_ms INTEGER,
					PRIMARY KEY (run_id, signal, key, step_key)
				) STRICT`,
				// Older runs stored only the earliest wake. Replay once to recover each signal's deadline.
				`UPDATE ${p}runs SET status = 'queued', wake_at = NULL, waiting_signals_json = NULL
				 WHERE status = 'suspended' AND wake_at IS NOT NULL AND waiting_signals_json IS NOT NULL`,
			],
		},
		{
			version: 6,
			statements: [
				`UPDATE ${p}runs SET workflow = 'tome.agentLoop' WHERE workflow = 'tome.agent.loop'`,
				`UPDATE ${p}runs SET workflow = 'tome.contextCompaction' WHERE workflow = 'tome.agent.compaction'`,
			],
		},
		{
			version: 7,
			statements: [
				`ALTER TABLE ${p}runs ADD COLUMN signal_schemas_json TEXT`,
				`ALTER TABLE ${p}signals ADD COLUMN validated INTEGER NOT NULL DEFAULT 0`,
			],
		},
		{
			version: 8,
			statements: [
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
					next_run_at INTEGER,
					last_run_at INTEGER,
					last_run_id TEXT,
					run_count INTEGER NOT NULL DEFAULT 0,
					max_runs INTEGER,
					metadata_json TEXT,
					created_at INTEGER NOT NULL,
					updated_at INTEGER NOT NULL
				) STRICT`,
				`CREATE INDEX IF NOT EXISTS ${p}schedules_due ON ${p}schedules (paused, next_run_at)`,
			],
		},
		{
			version: 9,
			statements: [
				`ALTER TABLE ${p}runs ADD COLUMN definition_revision TEXT`,
				`ALTER TABLE ${p}runs ADD COLUMN waiting_activities_json TEXT`,
			],
		},
		{
			version: 10,
			statements: [
				`CREATE TABLE ${p}run_sessions (name TEXT PRIMARY KEY, token TEXT NOT NULL) STRICT`,
				`ALTER TABLE ${p}runs ADD COLUMN session_name TEXT`,
				`CREATE INDEX ${p}runs_session ON ${p}runs (session_name, run_id)
				 WHERE session_name IS NOT NULL AND status IN ('queued','running','suspended','completing')`,
			],
		},
	];
}
