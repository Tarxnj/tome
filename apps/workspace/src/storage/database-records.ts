import {
	ChannelSummarySchema,
	SubagentRunSummarySchema,
	ApprovalRequestSchema,
	TOOL_POLICY_MODES,
	InstructionFilesSchema,
	ProjectDefaultsSchema,
	readSchema,
	type ApprovalRequest,
	type Agent,
	type ChannelSummary,
	type Skill,
	type SubagentRunSummary,
} from "@tome/shared";
import { Type } from "typebox";
import { Check } from "typebox/value";

const stringList = Type.Array(Type.String());
const toolPolicy = Type.Enum(TOOL_POLICY_MODES);
const channelFields = ChannelSummarySchema.properties;

export function parseJsonStringArray(raw: unknown): string[] {
	if (typeof raw !== "string") throw new Error("Invalid list in saved app configuration.");
	try {
		const values: unknown = JSON.parse(raw);
		if (Check(stringList, values)) return values;
	} catch (cause) {
		throw new Error("Invalid list in saved app configuration.", { cause });
	}
	throw new Error("Invalid list in saved app configuration.");
}

export function decodeAgent(row: Record<string, unknown>): Agent {
	const builtIn = Number(row.built_in) === 1;
	return {
		id: String(row.id),
		name: String(row.name),
		...(typeof row.defaults_json === "string"
			? { defaults: readSchema(ProjectDefaultsSchema, JSON.parse(row.defaults_json)) }
			: {}),
		...(typeof row.owner_profile === "string" && { ownerProfileId: row.owner_profile }),
		kind: row.kind === "profile" ? "profile" : "project",
		...(row.kind === "project" && {
			projectMachine: typeof row.project_machine === "string" ? row.project_machine : "",
		}),
		title: String(row.title ?? ""),
		roleDescription: String(row.role_description ?? ""),
		instructions: String(row.instructions ?? ""),
		...(row.instruction_files != null && {
			instructionFiles: readSchema(InstructionFilesSchema, row.instruction_files),
		}),
		avatarSeed: String(row.avatar_seed),
		provider: row.provider ? String(row.provider) : null,
		modelId: row.model_id ? String(row.model_id) : null,
		thinkingLevel: readSchema(channelFields.thinkingLevel, row.thinking_level ?? null),
		workspaceDir: String(row.workspace_dir),
		toolPolicy: readSchema(toolPolicy, row.tool_policy),
		enabledTools: parseJsonStringArray(row.enabled_tools_json),
		a2aExposed: row.a2a_exposed === undefined ? true : Number(row.a2a_exposed) === 1,
		allowSubagents: row.allow_subagents === undefined ? true : Number(row.allow_subagents) === 1,
		allowDelegation: row.allow_delegation === undefined ? true : Number(row.allow_delegation) === 1,
		pinned: Number(row.pinned) === 1,
		hidden: Number(row.hidden) === 1,
		paused: Number(row.paused) === 1,
		builtIn,
		createdAt: String(row.created_at),
		updatedAt: String(row.updated_at),
	};
}

export function decodeChannel(
	row: Record<string, unknown>,
	busyChannels?: ReadonlySet<string>,
	waitingApprovalChannels?: ReadonlySet<string>,
): ChannelSummary {
	const id = String(row.id);
	return {
		id,
		runtimeConversationId: Number(row.runtime_conversation_id),
		profileId: String(row.profile_id),
		projectId: row.agent_id === row.profile_id ? null : String(row.agent_id),
		agentId: String(row.agent_id),
		agentName: String(row.agent_name ?? row.name ?? "Agent"),
		agentAvatarSeed: String(row.agent_avatar_seed ?? row.agent_id),
		name: String(row.name),
		summary: row.summary ? String(row.summary) : null,
		opening: row.opening ? String(row.opening) : null,
		lastMessage: row.last_message ? String(row.last_message) : null,
		lastMessageRole: readSchema(channelFields.lastMessageRole, row.last_message_role ?? null),
		lastMessageAt: row.last_message_at ? String(row.last_message_at) : null,
		lastReadAt: row.last_read_at ? String(row.last_read_at) : null,
		pinned: Number(row.pinned) === 1,
		...(row.archived === 1 && { archived: true }),
		busy: busyChannels?.has(id) ?? false,
		waitingApproval: waitingApprovalChannels?.has(id) ?? false,
		...(row.moved_to ? { movedTo: String(row.moved_to) } : {}),
		...(row.move_pending ? { movePending: true } : {}),
		startedBy: readSchema(channelFields.startedBy, row.started_by ?? "user"),
		parentChannelId: row.parent_channel_id ? String(row.parent_channel_id) : null,
		parentAgentId: row.parent_agent_id ? String(row.parent_agent_id) : null,
		subagentRole: row.subagent_role ? String(row.subagent_role) : null,
		modelProvider: row.model_provider ? String(row.model_provider) : null,
		modelId: row.model_id ? String(row.model_id) : null,
		approvalMode: readSchema(channelFields.approvalMode, row.approval_mode ?? null),
		thinkingLevel: readSchema(channelFields.thinkingLevel, row.thinking_level ?? null),
		createdAt: String(row.created_at),
		updatedAt: String(row.updated_at),
	};
}

export function decodeSkill(row: Record<string, unknown>): Skill {
	return {
		slug: String(row.slug),
		title: String(row.title),
		summary: String(row.summary ?? ""),
		instructions: String(row.instructions),
		discoverable: row.discoverable === 1,
		shareWithPeers: row.share_with_peers === 1,
		agentIds: parseJsonStringArray(row.agent_ids_json),
		createdAt: String(row.created_at),
		updatedAt: String(row.updated_at),
	};
}

export function decodeApproval(row: Record<string, unknown>): ApprovalRequest {
	const args: unknown = JSON.parse(String(row.args_json));
	if (!Check(ApprovalRequestSchema.properties.args, args)) throw new TypeError("Invalid stored approval arguments");
	return {
		id: String(row.id),
		runId: String(row.run_id),
		channelId: String(row.channel_id),
		agentId: String(row.agent_id),
		agentName: String(row.agent_name ?? "Agent"),
		toolCallId: String(row.tool_call_id),
		toolName: String(row.tool_name),
		args,
		scope: String(row.scope),
		reason: String(row.reason),
		status: readSchema(ApprovalRequestSchema.properties.status, row.status),
		createdAt: String(row.created_at),
		decidedAt: row.decided_at ? String(row.decided_at) : null,
	};
}

export function decodeSubagent(row: Record<string, unknown>): SubagentRunSummary {
	return {
		id: String(row.id),
		parentChannelId: String(row.parent_channel_id),
		childChannelId: String(row.child_channel_id),
		parentAgentId: String(row.parent_agent_id),
		targetAgentId: String(row.target_agent_id),
		...(row.checkout_removed ? { checkoutRemoved: true } : {}),
		...(row.branch ? { branch: String(row.branch) } : {}),
		targetAgentName: String(row.target_agent_name ?? row.role ?? "Subagent"),
		targetAgentAvatarSeed: String(row.target_agent_avatar_seed ?? row.target_agent_id),
		kind: readSchema(SubagentRunSummarySchema.properties.kind, row.kind),
		role: String(row.role),
		task: String(row.task),
		readOnly: Number(row.read_only) === 1,
		status: readSchema(SubagentRunSummarySchema.properties.status, row.status),
		summary: row.summary ? String(row.summary) : null,
		error: row.error ? String(row.error) : null,
		createdAt: String(row.created_at),
		finishedAt: row.finished_at ? String(row.finished_at) : null,
	};
}
