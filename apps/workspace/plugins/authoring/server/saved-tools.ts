import type { SqliteDatabase, SqliteExecutor } from "@tome/spine/sqlite";
import { defineExtension, defineTool, type ToolExecutionApi } from "@tome/agent";
import { CodemodeSandbox } from "@tome/codemode";
import type { SavedTool } from "@tome/shared";
import { Type } from "typebox";

export const SAVED_TOOLS_EXTENSION = "tome-saved-tools";

export function listSavedTools(db: SqliteDatabase): Promise<SavedTool[]> {
	return db.all<SavedTool>(
		"SELECT name, agent_id AS agentId, description, code FROM tome_app_saved_tools ORDER BY name",
	);
}

export async function saveTool(db: SqliteDatabase, tool: SavedTool): Promise<boolean> {
	const { name, agentId, description, code } = tool;
	return db.transaction(async (tx) => {
		const existing = await tx.get<{ agent_id: string }>(
			"SELECT agent_id FROM tome_app_saved_tools WHERE name = ?",
			name,
		);
		if (existing && existing.agent_id !== agentId)
			throw new Error("This tool name is in use. Choose a different name.");
		await tx.run(
			`INSERT INTO tome_app_saved_tools (name, agent_id, description, code) VALUES (?, ?, ?, ?)
			 ON CONFLICT(name) DO UPDATE SET description = excluded.description, code = excluded.code`,
			name,
			agentId,
			description,
			code,
		);
		if (!existing) {
			await tx.run(
				`UPDATE tome_app_agents SET enabled_tools_json = json_insert(enabled_tools_json, '$[#]', ?)
				WHERE id = ? AND NOT EXISTS (SELECT 1 FROM json_each(enabled_tools_json) WHERE value = ?)`,
				name,
				agentId,
				name,
			);
		}
		return !!(await tx.get(
			"SELECT 1 FROM tome_app_agents, json_each(enabled_tools_json) WHERE tome_app_agents.id = ? AND value = ?",
			agentId,
			name,
		));
	});
}

export async function insertSavedTool(db: SqliteExecutor, tool: SavedTool): Promise<boolean> {
	return (
		(await db.runCounted(
			"INSERT INTO tome_app_saved_tools (name, agent_id, description, code) VALUES (?, ?, ?, ?) ON CONFLICT(name) DO NOTHING",
			tool.name,
			tool.agentId,
			tool.description,
			tool.code,
		)) > 0
	);
}

export async function deleteSavedTool(db: SqliteDatabase, agentId: string, name: string): Promise<boolean> {
	return db.transaction(async (tx) => {
		if (!(await tx.runCounted("DELETE FROM tome_app_saved_tools WHERE agent_id = ? AND name = ?", agentId, name)))
			return false;
		await tx.run(
			`UPDATE tome_app_agents SET enabled_tools_json =
			(SELECT json_group_array(value) FROM json_each(enabled_tools_json) WHERE value != ?) WHERE id = ?`,
			name,
			agentId,
		);
		return true;
	});
}

export async function runSavedTool(code: string, input: unknown, signal: AbortSignal) {
	const sandbox = new CodemodeSandbox();
	try {
		const result = await sandbox.execute(`const input = load("input");\n${code}`, { store: { input }, signal });
		if (!result.ok) throw new Error(result.error.message);
		if (result.value === undefined) throw new Error("The tool must return a JSON value.");
		return typeof result.value === "string" ? result.value : JSON.stringify(result.value);
	} finally {
		await sandbox.close();
	}
}

export function savedToolsExtension(rows: readonly SavedTool[], agentId: (api: ToolExecutionApi) => Promise<string>) {
	return defineExtension({
		name: SAVED_TOOLS_EXTENSION,
		tools: rows.map((row) =>
			defineTool({
				name: row.name,
				description: row.description,
				parameters: Type.Object({ input: Type.Unknown({ description: "JSON input to this tool" }) }),
				replay: "safe",
				async execute({ input }, api) {
					if ((await agentId(api)) !== row.agentId) throw new Error("This tool belongs to a different agent.");
					return { output: [{ type: "text", text: await runSavedTool(row.code, input, api.signal) }] };
				},
			}),
		),
	});
}
