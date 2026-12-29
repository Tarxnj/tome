import { randomUUID } from "node:crypto";
import type { SqliteExecutor } from "@tome/kit/sqlite";
import { AuditEventSchema, type AuditEvent, readSchema } from "@tome/shared";

export async function recordAudit(
	executor: SqliteExecutor,
	input: Omit<AuditEvent, "id" | "createdAt">,
): Promise<AuditEvent> {
	const id = `aud-${randomUUID().slice(0, 12)}`;
	const now = new Date().toISOString();
	await executor.run(
		`INSERT INTO tome_app_audit_events (
			id, agent_id, agent_name, channel_id, started_by, action, tool_name, subject, outcome, decision, created_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		id,
		input.agentId,
		input.agentName,
		input.channelId,
		input.startedBy,
		input.action,
		input.toolName,
		input.subject,
		input.outcome,
		input.decision,
		now,
	);
	return { id, ...input, createdAt: now };
}

export async function listAuditEvents(
	db: SqliteExecutor,
	{ agentId, limit = 200 }: { agentId?: string; limit?: number },
): Promise<AuditEvent[]> {
	const count = Number.isFinite(limit) ? Math.min(Math.max(Math.floor(limit), 1), 1000) : 200;
	const filter = agentId
		? `WHERE e.agent_id = ? OR EXISTS (
			SELECT 1 FROM tome_app_channels c
			WHERE c.id = e.channel_id AND c.agent_id = e.agent_id AND c.profile_id = ?
		)`
		: "";
	const rows = await db.all(
		`SELECT e.id, e.agent_id AS agentId, e.agent_name AS agentName, e.channel_id AS channelId,
			e.started_by AS startedBy, e.action, e.tool_name AS toolName, e.subject, e.outcome, e.decision, e.created_at AS createdAt
		 FROM tome_app_audit_events e ${filter}
		 ORDER BY e.created_at DESC, e.rowid DESC LIMIT ?`,
		...(agentId ? [agentId, agentId] : []),
		count,
	);
	return rows.map((row) => readSchema(AuditEventSchema, row));
}
