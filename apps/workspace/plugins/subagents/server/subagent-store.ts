import { randomUUID } from "node:crypto";
import type { SubagentRunSummary } from "@tome/shared";
import type { SqliteDatabase, SqliteExecutor } from "@tome/spine/sqlite";
import { decodeSubagent } from "../../../src/storage/database-records.js";

/** Keep the visible helper status consistent even when the host stops before it emits an event. */
export async function initializeHelperApprovals(tx: SqliteExecutor) {
	await tx.exec(`
		CREATE TRIGGER IF NOT EXISTS tome_app_helper_waiting AFTER INSERT ON tome_app_approvals
		WHEN NEW.status='pending' BEGIN
			UPDATE tome_app_subagents SET status='waiting_approval'
			WHERE child_channel_id=NEW.channel_id AND status='running' AND finished_at IS NULL;
		END;

		CREATE TRIGGER IF NOT EXISTS tome_app_helper_resumed AFTER UPDATE OF status ON tome_app_approvals
		WHEN OLD.status='pending' AND NEW.status!='pending' BEGIN
			UPDATE tome_app_subagents SET status='running'
			WHERE child_channel_id=NEW.channel_id AND status='waiting_approval' AND finished_at IS NULL
			AND NOT EXISTS (SELECT 1 FROM tome_app_approvals WHERE channel_id=NEW.channel_id AND status='pending');
		END;

		UPDATE tome_app_subagents SET status=CASE WHEN EXISTS (
			SELECT 1 FROM tome_app_approvals WHERE channel_id=child_channel_id AND status='pending'
		) THEN 'waiting_approval' ELSE 'running' END
		WHERE finished_at IS NULL AND status IN ('running','waiting_approval');
	`);
	await tx.run("INSERT INTO tome_app_migrations VALUES(23,'helper-approvals',?)", new Date().toISOString());
}

export async function initializeHelperMessages(db: SqliteDatabase) {
	await db.exec(`
		CREATE INDEX IF NOT EXISTS tome_app_placed_inputs ON tome_submissions(conversation_id, entry_id)
		WHERE type='input' AND entry_id IS NOT NULL;

		CREATE TRIGGER IF NOT EXISTS tome_app_helper_admitted AFTER INSERT ON tome_submissions
		WHEN NEW.type='input' AND EXISTS (
			SELECT 1 FROM tome_app_channels WHERE runtime_conversation_id=NEW.conversation_id AND started_by='subagent'
		) AND (
			(NEW.request_id LIKE '["helper",%' AND json_type(NEW.draft_json,'$.content')='text')
			OR (json_extract(NEW.draft_json,'$.entry.kind')='workspace.user' AND json_extract(NEW.draft_json,'$.entry.data.owner')=1)
		)
		BEGIN
			UPDATE tome_app_subagents SET status='running', summary=NULL, error=NULL, finished_at=NULL
			WHERE finished_at IS NOT NULL AND id=(
				SELECT s.id FROM tome_app_channels c JOIN tome_app_subagents s
				ON s.child_channel_id=c.id AND s.parent_channel_id=c.parent_channel_id
				WHERE c.runtime_conversation_id=NEW.conversation_id ORDER BY s.created_at DESC LIMIT 1
			);
		END;
	`);
}

// A formatting correction adds a user entry to the same run. Only a placed input
// starts or steers the work, and a saved assistant message can still be stopped.
export async function helperWasStopped(db: SqliteExecutor, conversation: number, through: number) {
	const input = await db.get<{ status: string; reason: string | null }>(
		`SELECT status, json_extract(settlement_json, '$.reason') AS reason FROM tome_submissions
		 WHERE conversation_id = ? AND type = 'input' AND entry_id <= ?
		 ORDER BY entry_id DESC LIMIT 1`,
		conversation,
		through,
	);
	return input?.status === "unanswered" && input.reason === "aborted";
}

const subagentQuery = `SELECT s.*, w.branch, w.folder='' AS checkout_removed, b.name AS target_agent_name, b.avatar_seed AS target_agent_avatar_seed
 FROM tome_app_subagents s
 LEFT JOIN tome_app_checkouts w ON w.channel = s.child_channel_id AND w.branch = 'tome/' || s.id
 LEFT JOIN tome_app_agents b ON b.id = s.target_agent_id`;

export async function createSubagent(
	sqlite: SqliteDatabase,
	input: {
		id?: string;
		parentChannelId: string;
		childChannelId: string;
		parentAgentId: string;
		targetAgentId: string;
		kind: "subagent" | "delegation";
		role: string;
		task: string;
		readOnly: boolean;
	},
): Promise<SubagentRunSummary> {
	const id = input.id ?? `sub-${randomUUID().slice(0, 10)}`;
	const now = new Date().toISOString();
	await sqlite.run(
		`INSERT INTO tome_app_subagents (
				id, parent_channel_id, child_channel_id, parent_agent_id, target_agent_id,
				kind, role, task, read_only, status, summary, error, created_at, finished_at
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'running', NULL, NULL, ?, NULL) ON CONFLICT(id) DO NOTHING`,
		id,
		input.parentChannelId,
		input.childChannelId,
		input.parentAgentId,
		input.targetAgentId,
		input.kind,
		input.role,
		input.task,
		input.readOnly ? 1 : 0,
		now,
	);
	const record = await getSubagent(sqlite, id);
	if (!record) throw new Error("Subagent record was not saved.");
	return record;
}

export async function getSubagent(sqlite: SqliteDatabase, id: string): Promise<SubagentRunSummary | undefined> {
	const row = await sqlite.get<Record<string, unknown>>(
		`${subagentQuery}
			 WHERE s.id = ?`,
		id,
	);
	return row ? decodeSubagent(row) : undefined;
}

export async function updateSubagent(
	sqlite: SqliteDatabase,
	id: string,
	patch: Partial<{
		status: SubagentRunSummary["status"];
		summary: string | null;
		error: string | null;
		finishedAt: string | null;
		ifIdleAt: number;
	}>,
): Promise<SubagentRunSummary | undefined> {
	const fields = [];
	const values = [];
	for (const [column, value] of [
		["status", patch.status],
		["summary", patch.summary],
		["error", patch.error],
		["finished_at", patch.finishedAt],
	] as const) {
		if (value === undefined) continue;
		fields.push(`${column} = ?`);
		values.push(value);
	}
	if (fields.length) {
		const progress = (patch.status === "running" || patch.status === "waiting_approval") && patch.finishedAt !== null;
		const idle = ` AND finished_at IS NULL AND NOT EXISTS (
			SELECT 1 FROM tome_app_channels c JOIN tome_conversations v ON v.id=c.runtime_conversation_id
			WHERE c.id=child_channel_id AND (v.active_run_json IS NOT NULL OR EXISTS (
				SELECT 1 FROM tome_entries e WHERE e.conversation_id=v.id AND e.id>?
			))
		)`;
		const condition = patch.ifIdleAt !== undefined ? idle : progress ? " AND finished_at IS NULL" : "";
		await sqlite.run(
			`UPDATE tome_app_subagents SET ${fields.join(", ")} WHERE id = ?${condition}`,
			...values,
			id,
			...(patch.ifIdleAt !== undefined ? [patch.ifIdleAt] : []),
		);
	}
	return getSubagent(sqlite, id);
}

export async function listSubagents(sqlite: SqliteDatabase, parentChannelId?: string): Promise<SubagentRunSummary[]> {
	const rows = parentChannelId
		? await sqlite.all<Record<string, unknown>>(
				`${subagentQuery}
					 WHERE s.parent_channel_id = ? AND (
						s.status IN ('running', 'waiting_approval') OR s.id IN (
							SELECT id FROM tome_app_subagents WHERE parent_channel_id = ? ORDER BY created_at DESC LIMIT 60
						)
					 )
					 ORDER BY s.created_at DESC`,
				parentChannelId,
				parentChannelId,
			)
		: await sqlite.all<Record<string, unknown>>(
				`${subagentQuery}
					 ORDER BY s.created_at DESC LIMIT 100`,
			);
	return rows.map(decodeSubagent);
}

export async function listActiveSubagents(
	sqlite: SqliteDatabase,
	parentChannelId?: string,
): Promise<SubagentRunSummary[]> {
	const rows = parentChannelId
		? await sqlite.all<Record<string, unknown>>(
				`${subagentQuery}
					 WHERE s.parent_channel_id = ? AND s.status IN ('running', 'waiting_approval')
					 ORDER BY s.created_at ASC`,
				parentChannelId,
			)
		: await sqlite.all<Record<string, unknown>>(
				`${subagentQuery}
					 WHERE s.status IN ('running', 'waiting_approval')
					 ORDER BY s.created_at ASC`,
			);
	return rows.map(decodeSubagent);
}
