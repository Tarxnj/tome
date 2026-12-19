import type { SqliteExecutor } from "@tome/core/sqlite";

/** An underscore in a previously registered tool could represent any punctuation. */
export async function initializeMcpApprovals(tx: SqliteExecutor) {
	if (await tx.get("SELECT 1 FROM pragma_table_info('tome_app_approval_rules') WHERE name='legacy_mcp'")) return;
	const renamed = "tool_name GLOB 'mcp__*__*_*' OR (tool_name GLOB 'mcp__*__*' AND length(tool_name)>64)";
	// A wildcard rule can name the tool only in remote:<machine>:<tool>:sha256:<digest>.
	// A trailing wildcard inside the name can also match a tool that was shortened.
	await tx.exec(`
		ALTER TABLE tome_app_approval_rules ADD COLUMN legacy_mcp INTEGER NOT NULL DEFAULT 0;
		ALTER TABLE tome_app_approvals ADD COLUMN legacy_mcp INTEGER NOT NULL DEFAULT 0;
		WITH remote_scopes(id, tail) AS (
			SELECT id, substr(scope_pattern, instr(scope_pattern, ':mcp__') + 1)
			FROM tome_app_approval_rules WHERE tool_name='*' AND scope_pattern GLOB 'remote:*:mcp__*'
		), remote_tools(id, tool_name) AS (
			SELECT id, substr(tail, 1, instr(tail || ':', ':') - 1) FROM remote_scopes
		)
		UPDATE tome_app_approval_rules SET legacy_mcp=1,
			decision=CASE WHEN decision='allow' THEN 'ask' ELSE decision END
			WHERE ${renamed} OR id IN (
				SELECT id FROM remote_tools WHERE ${renamed} OR tool_name GLOB 'mcp__*__*[*]'
			);
		UPDATE tome_app_approvals SET legacy_mcp=1 WHERE ${renamed};
		UPDATE tome_app_approvals SET status='cancelled', wake_pending=1, decided_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
			WHERE legacy_mcp=1 AND status='pending';
	`);
}
