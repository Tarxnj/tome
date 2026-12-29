import type { TomeDb } from "../../../src/storage/database.js";
import { decodeApproval } from "../../../src/storage/database-records.js";
import { AssistantEntry, type ConversationId, type EntryId } from "@tome/agent";
import { randomUUID } from "node:crypto";
import type { SqliteExecutor } from "@tome/kit/sqlite";
import { HttpError } from "@tome/kit/http";
import { requiresManagedConfirmation } from "./policy.js";
import {
	type ApprovalDecision,
	type ApprovalRule,
	type ApprovalRequest,
	requiresSingleApproval,
	APP_SIGN_IN_SCOPE,
	readToolName,
	toolDetailSummary,
} from "@tome/shared";

/** Decisions, remembered rules and the wake queue share one workspace transaction. */
// Keep the original argument digest across moves without modifying the workflow's recorded input.
export const recoveredApprovalsSchema = `CREATE TABLE IF NOT EXISTS tome_app_recovered_approvals (
	approval_id TEXT PRIMARY KEY REFERENCES tome_app_approvals(id) ON UPDATE CASCADE ON DELETE CASCADE,
	original_hash TEXT NOT NULL
) WITHOUT ROWID`;

export async function initializeApprovalCalls(tx: SqliteExecutor) {
	// Keep the unique constraint on the durable key. Existing waits still use the original provider ID.
	if (!(await tx.get("SELECT 1 FROM pragma_table_info('tome_app_approvals') WHERE name='call_key'"))) {
		await tx.exec(`
			ALTER TABLE tome_app_approvals RENAME COLUMN tool_call_id TO call_key;
			ALTER TABLE tome_app_approvals ADD COLUMN tool_call_id TEXT NOT NULL DEFAULT '';
			ALTER TABLE tome_app_approvals ADD COLUMN response_id INTEGER;
			UPDATE tome_app_approvals SET tool_call_id=call_key;
		`);
		// A host can stop after saving a request but before the workflow starts waiting for its signal.
		if (await tx.get("SELECT 1 FROM sqlite_master WHERE type='table' AND name='tome_entries'")) {
			await tx.run(
				`UPDATE tome_app_approvals AS a SET response_id=(
					SELECT e.id FROM tome_entries e JOIN tome_app_channels c ON c.runtime_conversation_id=e.conversation_id
					WHERE c.id=a.channel_id AND e.kind=? ORDER BY e.id DESC LIMIT 1
				) WHERE status='pending' OR wake_pending=1`,
				AssistantEntry.kind,
			);
		}
	}
}

export type LegacyApprovalCall = {
	conversationId: ConversationId;
	responseId: EntryId;
	toolCallId: string;
	toolName: string;
	startedAt: string;
	finishedAt: string;
};

export class ApprovalStore {
	constructor(private readonly db: Pick<TomeDb, "sqlite" | "recordAudit" | "policy">) {}
	async listRules(): Promise<ApprovalRule[]> {
		const rows = await this.db.sqlite.all<Record<string, unknown>>(
			`SELECT r.*, b.name AS agent_name
			 FROM tome_app_approval_rules r
			 LEFT JOIN tome_app_agents b ON b.id = r.agent_id
			 ORDER BY r.created_at DESC`,
		);
		return rows.map(approvalRule);
	}

	async createRule(
		input: {
			agentId: string;
			toolName: string;
			scopePattern: string;
			scopeMatch?: "exact" | "pattern";
			decision: "allow" | "deny" | "ask";
		},
		executor: SqliteExecutor = this.db.sqlite,
	): Promise<ApprovalRule> {
		const id = `rule-${randomUUID().slice(0, 8)}`;
		const now = new Date().toISOString();
		await executor.run(
			`INSERT INTO tome_app_approval_rules (id, agent_id, tool_name, scope_pattern, scope_match, decision, created_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?)`,
			id,
			input.agentId,
			input.toolName,
			input.scopePattern || "*",
			input.scopeMatch ?? "pattern",
			input.decision,
			now,
		);
		const row = await executor.get<Record<string, unknown>>(
			`SELECT r.*, b.name AS agent_name
			 FROM tome_app_approval_rules r
			 LEFT JOIN tome_app_agents b ON b.id = r.agent_id
			 WHERE r.id = ?`,
			id,
		);
		if (!row) throw new Error("Approval rule was not saved.");
		return approvalRule(row);
	}

	async deleteRule(id: string): Promise<boolean> {
		return (await this.db.sqlite.runCounted("DELETE FROM tome_app_approval_rules WHERE id = ?", id)) > 0;
	}

	async byRunCall(
		runId: string,
		toolCallId: string,
		responseId?: number,
		legacyWake = false,
	): Promise<(ApprovalRequest & { callKey: string; argsHash: string; originalHash?: string }) | undefined> {
		const row = await this.db.sqlite.get<Record<string, unknown>>(
			`SELECT a.*, b.name AS agent_name, r.original_hash
			 FROM tome_app_approvals a
			 LEFT JOIN tome_app_agents b ON b.id = a.agent_id
			 LEFT JOIN tome_app_recovered_approvals r ON r.approval_id = a.id
			 WHERE a.run_id = ? AND a.tool_call_id = ?
			   AND (? IS NULL OR a.response_id = ? OR (a.response_id IS NULL AND (a.status = 'pending' OR ?)))
			 ORDER BY a.rowid DESC LIMIT 1`,
			runId,
			toolCallId,
			responseId ?? null,
			responseId ?? null,
			Number(legacyWake),
		);
		if (!row) return undefined;
		const approval = decodeApproval(row);
		return {
			...approval,
			status: row.legacy_mcp === 1 ? "cancelled" : approval.status,
			callKey: String(row.call_key),
			argsHash: String(row.args_hash),
			...(typeof row.original_hash === "string" && { originalHash: row.original_hash }),
		};
	}

	async get(id: string, executor: SqliteExecutor = this.db.sqlite): Promise<ApprovalRequest | undefined> {
		const row = await executor.get<Record<string, unknown>>(
			`SELECT a.*, b.name AS agent_name
			 FROM tome_app_approvals a
			 LEFT JOIN tome_app_agents b ON b.id = a.agent_id
			 WHERE a.id = ?`,
			id,
		);
		return row ? decodeApproval(row) : undefined;
	}

	async request(input: {
		runId: string;
		channelId: string;
		agentId: string;
		toolCallId: string;
		responseId?: number;
		toolName: string;
		args: Record<string, unknown>;
		argsHash: string;
		scope: string;
		reason: string;
	}): Promise<{ approval: ApprovalRequest; callKey: string; inserted: boolean }> {
		const id = `apr-${randomUUID().slice(0, 10)}`;
		const key =
			input.responseId === undefined ? input.toolCallId : JSON.stringify([input.responseId, input.toolCallId]);
		const now = new Date().toISOString();
		const inserted =
			(await this.db.sqlite.runCounted(
				`INSERT INTO tome_app_approvals (
					id, run_id, channel_id, agent_id, call_key, response_id, tool_call_id, tool_name,
					args_json, args_hash, scope, reason, status, created_at, decided_at
				) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, NULL)
				ON CONFLICT(run_id, call_key) DO NOTHING`,
				id,
				input.runId,
				input.channelId,
				input.agentId,
				key,
				input.responseId ?? null,
				input.toolCallId,
				input.toolName,
				JSON.stringify(input.args),
				input.argsHash,
				input.scope,
				input.reason,
				now,
			)) > 0;
		const row = await this.byRunCall(input.runId, input.toolCallId, input.responseId);
		if (!row) throw new Error("Approval was not saved.");
		return { approval: row, callKey: row.callKey, inserted };
	}

	async decide(
		id: string,
		decision: ApprovalDecision,
		verifyApp?: (approval: ApprovalRequest, tx: SqliteExecutor) => Promise<void>,
	): Promise<{ approval: ApprovalRequest; transitioned: boolean } | undefined> {
		return this.db.sqlite.transaction(async (tx) => {
			const changed = await tx.runCounted(
				"UPDATE tome_app_approvals SET status = ?, decided_at = ?, wake_pending = 1 WHERE id = ? AND status = 'pending'",
				decision,
				new Date().toISOString(),
				id,
			);
			const approval = await this.get(id, tx);
			if (!approval) return undefined;
			if (!changed) return { approval, transitioned: false };
			if (
				decision !== "allow_once" &&
				decision !== "deny" &&
				(requiresSingleApproval(approval.scope) || requiresManagedConfirmation(this.db.policy, approval.toolName))
			) {
				throw new HttpError(409, "Choose Allow once or Decline for this specific request.");
			}
			if (approval.scope === APP_SIGN_IN_SCOPE && decision === "allow_once") {
				if (!verifyApp) throw new Error("Resume this app request from the running workspace.");
				await verifyApp(approval, tx);
			}
			if (decision === "allow_always") {
				await this.createRule(
					{
						agentId: approval.agentId,
						toolName: approval.toolName,
						scopePattern: approval.scope,
						scopeMatch: "exact",
						decision: "allow",
					},
					tx,
				);
			}
			const labels = {
				deny: "Denied by user",
				allow_always: "Approved (always)",
				allow_conversation: "Approved for conversation",
				allow_once: "Approved once",
			} satisfies Record<ApprovalDecision, string>;
			await this.db.recordAudit(
				{
					agentId: approval.agentId,
					agentName: approval.agentName,
					channelId: approval.channelId,
					startedBy: "user",
					action: readToolName(approval.toolName).label,
					toolName: approval.toolName,
					subject: toolDetailSummary(approval.toolName, approval.args) || approval.toolName,
					outcome: decision === "deny" ? "refused" : "allowed",
					decision: labels[decision],
				},
				tx,
			);
			return { approval, transitioned: true };
		});
	}

	async wakeKey(id: string) {
		const request = await this.db.sqlite.get<{ call_key: string }>(
			"SELECT call_key FROM tome_app_approvals WHERE id=?",
			id,
		);
		return request?.call_key;
	}

	async listWakes(): Promise<
		Array<{ id: string; runId: string; toolCallId: string; status: ApprovalDecision | "cancelled" }>
	> {
		return this.db.sqlite.all(
			"SELECT id, run_id AS runId, tool_call_id AS toolCallId, CASE WHEN legacy_mcp=1 THEN 'cancelled' ELSE status END AS status FROM tome_app_approvals WHERE wake_pending = 1",
		);
	}

	async acknowledgeWake(id: string): Promise<void> {
		await this.db.sqlite.run("UPDATE tome_app_approvals SET wake_pending = 0 WHERE id = ? AND wake_pending = 1", id);
	}

	async cancelForRun(runId: string): Promise<void> {
		await this.db.sqlite.run(
			`UPDATE tome_app_approvals SET status = 'cancelled', decided_at = ? WHERE run_id = ? AND status = 'pending'`,
			new Date().toISOString(),
			runId,
		);
	}

	async cancelForChannel(channelId: string): Promise<void> {
		await this.db.sqlite.run(
			`UPDATE tome_app_approvals SET status = 'cancelled', decided_at = ? WHERE channel_id = ? AND status = 'pending'`,
			new Date().toISOString(),
			channelId,
		);
	}

	async cancelForAgent(agentId: string): Promise<void> {
		await this.db.sqlite.run(
			`UPDATE tome_app_approvals SET status = 'cancelled', decided_at = ? WHERE agent_id = ? AND status = 'pending'`,
			new Date().toISOString(),
			agentId,
		);
	}

	async pendingIds(by: "channel" | "run", channelId?: string): Promise<Set<string>> {
		const column = by === "channel" ? "channel_id" : "run_id";
		const rows = await this.db.sqlite.all<{ id: string }>(
			`SELECT DISTINCT ${column} AS id FROM tome_app_approvals WHERE status = 'pending'${channelId ? " AND channel_id = ?" : ""}`,
			...(channelId ? [channelId] : []),
		);
		return new Set(rows.map((row) => row.id));
	}

	async list(options: { channelId?: string; status?: "pending" | "all" } = {}): Promise<ApprovalRequest[]> {
		const where: string[] = [];
		const params: string[] = [];
		if (options.channelId) {
			where.push("a.channel_id = ?");
			params.push(options.channelId);
		}
		if (options.status === "pending") {
			where.push("a.status = 'pending'");
		}
		const limitSql = options.channelId ? "" : " LIMIT 200";
		const rows = await this.db.sqlite.all<Record<string, unknown>>(
			`SELECT a.*, b.name AS agent_name
			 FROM tome_app_approvals a
			 LEFT JOIN tome_app_agents b ON b.id = a.agent_id
			 ${where.length > 0 ? `WHERE ${where.join(" AND ")}` : ""}
			 ORDER BY a.created_at DESC${limitSql}`,
			...params,
		);
		return rows.map(decodeApproval);
	}

	async legacyRefusals(calls: readonly LegacyApprovalCall[]) {
		return this.db.sqlite.all<{ idx: number; status: "deny" | "cancelled" | null }>(
			`SELECT call.key AS idx, (
				SELECT a.status FROM tome_app_approvals a
				WHERE a.channel_id = c.id AND a.status IN ('deny', 'cancelled')
				  AND a.created_at BETWEEN json_extract(call.value, '$.startedAt') AND json_extract(call.value, '$.finishedAt')
				  AND a.tool_call_id = json_extract(call.value, '$.toolCallId')
				  AND a.tool_name = json_extract(call.value, '$.toolName')
				  AND (a.response_id IS NULL OR a.response_id = json_extract(call.value, '$.responseId'))
				ORDER BY a.response_id IS NULL, a.created_at DESC, a.rowid DESC LIMIT 1
			) AS status
			FROM json_each(?) call
			JOIN tome_app_channels c ON c.runtime_conversation_id = json_extract(call.value, '$.conversationId')`,
			JSON.stringify(calls),
		);
	}

	async hasConversationAllowance(
		channelId: string,
		agentId: string,
		toolName: string,
		scope: string,
	): Promise<boolean> {
		const row = await this.db.sqlite.get<{ id: string }>(
			`SELECT id FROM tome_app_approvals
			 WHERE channel_id = ? AND agent_id = ? AND tool_name = ? AND status = 'allow_conversation'
			 AND scope = ? AND legacy_mcp = 0
			 LIMIT 1`,
			channelId,
			agentId,
			toolName,
			scope,
		);
		return row !== undefined;
	}
}
function approvalRule(row: Record<string, unknown>): ApprovalRule {
	if (row.decision !== "allow" && row.decision !== "deny" && row.decision !== "ask")
		throw new Error("Invalid stored approval decision.");
	if (row.scope_match !== "pattern" && row.scope_match !== "exact") throw new Error("Invalid stored approval scope.");
	return {
		id: String(row.id),
		agentId: String(row.agent_id),
		agentName: row.agent_name ? String(row.agent_name) : null,
		toolName: String(row.tool_name),
		scopePattern: String(row.scope_pattern),
		scopeMatch: row.scope_match,
		...(row.legacy_mcp === 1 && { legacyMcp: true }),
		decision: row.decision,
		createdAt: String(row.created_at),
	};
}
