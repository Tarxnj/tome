import { channelSearchText } from "../../workspace/server/search.js";
import { randomUUID } from "node:crypto";
import type { SqliteExecutor } from "@tome/kit/sqlite";
import { type Agent, ChannelSummarySchema } from "@tome/shared";
import { Type, type Static } from "typebox";

export type ImportedAgent = Omit<Agent, "createdAt" | "updatedAt">;
export const ImportedChannelSchema = Type.Object({
	profileId: Type.Optional(Type.String()),
	...Type.Pick(ChannelSummarySchema, [
		"id",
		"runtimeConversationId",
		"agentId",
		"name",
		"summary",
		"opening",
		"lastMessage",
		"lastMessageRole",
		"lastMessageAt",
		"pinned",
		"archived",
		"startedBy",
		"modelProvider",
		"modelId",
		"thinkingLevel",
	]).properties,
	approvalMode: Type.Optional(ChannelSummarySchema.properties.approvalMode),
});
export type ImportedChannel = Static<typeof ImportedChannelSchema>;

export async function insertAgent(sqlite: SqliteExecutor, input: ImportedAgent): Promise<boolean> {
	const now = new Date().toISOString();
	const count = await sqlite.runCounted(
		`INSERT INTO tome_app_agents (
				id, name, title, role_description, instructions, avatar_seed,
				provider, model_id, thinking_level, workspace_dir, tool_policy,
				enabled_tools_json, a2a_exposed, allow_subagents, allow_delegation,
				pinned, hidden, paused, built_in, created_at, updated_at, project_machine,defaults_json,kind,owner_profile,instruction_files
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`,
		input.id,
		input.name,
		input.title,
		input.roleDescription,
		input.instructions,
		input.avatarSeed,
		input.provider,
		input.modelId,
		input.thinkingLevel,
		input.workspaceDir,
		input.toolPolicy,
		JSON.stringify(input.enabledTools),
		input.a2aExposed ? 1 : 0,
		input.allowSubagents ? 1 : 0,
		input.allowDelegation ? 1 : 0,
		input.pinned ? 1 : 0,
		input.hidden ? 1 : 0,
		input.paused ? 1 : 0,
		input.builtIn ? 1 : 0,
		now,
		now,
		input.projectMachine ?? null,
		input.defaults ? JSON.stringify(input.defaults) : null,
		input.kind,
		input.ownerProfileId ?? null,
		input.instructionFiles ?? null,
	);
	return count > 0;
}

export async function insertChannel(sqlite: SqliteExecutor, input: ImportedChannel): Promise<boolean> {
	const now = new Date().toISOString();
	const count = await sqlite.runCounted(
		`INSERT INTO tome_app_channels (
				id, runtime_conversation_id, agent_id, name, summary, opening,
				last_message, last_message_role, last_message_at, last_read_at,
				pinned, archived, started_by, parent_channel_id, parent_agent_id, subagent_role,
				model_provider, model_id, thinking_level, approval_mode, created_at, updated_at,profile_id,search_text
			) VALUES (CASE WHEN EXISTS (SELECT 1 FROM tome_app_channels WHERE id = ?) THEN ? ELSE ? END, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(runtime_conversation_id) DO NOTHING`,
		input.id,
		`ch-${randomUUID().slice(0, 10)}`,
		input.id,
		input.runtimeConversationId,
		input.agentId,
		input.name,
		input.summary,
		input.opening,
		input.lastMessage,
		input.lastMessageRole,
		input.lastMessageAt,
		now,
		input.pinned ? 1 : 0,
		input.archived ? 1 : 0,
		input.startedBy,
		input.modelProvider,
		input.modelId,
		input.thinkingLevel,
		input.approvalMode ?? null,
		now,
		now,
		input.profileId ?? "agent-tome",
		channelSearchText(input),
	);
	return count > 0;
}
