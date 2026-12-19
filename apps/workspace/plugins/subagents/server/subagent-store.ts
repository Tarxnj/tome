import { randomUUID } from "node:crypto";
import type { SubagentRunSummary } from "@tome/shared";
import type { SqliteDatabase } from "@tome/core/sqlite";
import { decodeSubagent } from "../../../src/storage/database-records.js";

const subagentQuery = `SELECT s.*, w.branch, w.folder='' AS checkout_removed, b.name AS target_agent_name, b.avatar_seed AS target_agent_avatar_seed
 FROM tome_app_subagents s
 LEFT JOIN tome_app_checkouts w ON w.channel = s.child_channel_id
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
	}>,
): Promise<SubagentRunSummary | undefined> {
	const existing = await getSubagent(sqlite, id);
	if (!existing) return undefined;
	await sqlite.run(
		`UPDATE tome_app_subagents SET status = ?, summary = ?, error = ?, finished_at = ? WHERE id = ?`,
		patch.status ?? existing.status,
		patch.summary !== undefined ? patch.summary : existing.summary,
		patch.error !== undefined ? patch.error : existing.error,
		patch.finishedAt !== undefined ? patch.finishedAt : existing.finishedAt,
		id,
	);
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
