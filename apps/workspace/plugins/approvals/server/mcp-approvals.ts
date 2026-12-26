import { APP_SIGN_IN_SCOPE } from "@tome/shared";
import type { SqliteExecutor } from "@tome/spine/sqlite";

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

/** A tool alias can outlive its login or server. Retain history and denials but retire the old permissions. */
export async function retireMcpAccess(tx: SqliteExecutor, slug: string, removedId?: string) {
	const scope = `mcp__${slug}`;
	const prefix = `${scope}__`;
	await tx.run(
		`UPDATE tome_app_approval_rules SET decision='ask'
		WHERE decision='allow' AND (instr(tool_name,?)=1 OR
			(tool_name='*' AND (scope_pattern=? OR (scope_pattern GLOB 'remote:*' AND instr(scope_pattern,?)>0))))`,
		prefix,
		scope,
		`:${prefix}`,
	);
	await tx.run(
		`UPDATE tome_app_approvals SET legacy_mcp=1,
		wake_pending=CASE WHEN status='pending' THEN 1 ELSE wake_pending END,
		decided_at=CASE WHEN status='pending' THEN ? ELSE decided_at END,
		status=CASE WHEN status='pending' THEN 'cancelled' ELSE status END
		WHERE legacy_mcp=0 AND (
			instr(tool_name,?)=1 OR
			(tool_name='app_access' AND scope=? AND status='pending' AND json_extract(args_json,'$.appId')=?)
		) AND status IN ('pending','allow_once','allow_always','allow_conversation')`,
		new Date().toISOString(),
		prefix,
		APP_SIGN_IN_SCOPE,
		removedId ?? null,
	);
}
