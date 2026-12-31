import { onMachine } from "../../execution/server/remote-workspace.js";
import { chatFolder } from "../../../src/workers/workspace-isolation.js";
import { restrictTools, AgentContextState, type AgentContextValue } from "../../../src/agent-context.js";
import type {
	AttachmentSummary,
	Agent,
	ChannelStarter,
	ChannelSummary,
	CompactionResult,
	ThinkingLevel,
} from "@tome/shared";
import type { Checkout } from "../../git/server/checkout.js";
import { requestHash } from "./message-receipts.js";
import { buildTranscript, forkBoundary } from "./transcript.js";
import { type AgentRuntime, type Conversation, conversationId, type ToolRegistration } from "@tome/agent";
import type { AuthManager } from "../../providers/server/auth-manager.js";
import { bindProfile } from "../../agents/server/profile.js";
import { HttpError } from "@tome/kit/http";
import { DEFAULT_AGENT_ID, type TomeDb, type StoredAttachment } from "../../../src/storage/database.js";
import type { EventHub } from "../../../src/http/websocket-events.js";
import type { AgentExtension } from "../../../src/extensions/agent-extension.js";
import type { WorkspaceRuntime } from "../../../src/workspace-runtime.js";
import type { ChannelStreams } from "./channel-streams.js";

export type ChannelHost = {
	readonly extensions: () => readonly AgentExtension[];
	readonly db: TomeDb;
	readonly runtime: AgentRuntime<ToolRegistration>;
	readonly auth: AuthManager;
	readonly events: EventHub;
	readonly streams: Pick<ChannelStreams, "remember" | "compaction">;
	readonly workspace: Pick<WorkspaceRuntime, "store" | "availableTools" | "getChannelSummary">;
};

function requireActiveAgent(agent: Agent) {
	if (agent.paused || agent.hidden) throw new HttpError(409, "Choose an active profile or project.");
}

export function unavailableModel() {
	return new HttpError(
		400,
		"No AI provider is available for the selected model. Choose another model or reconnect in AI Providers.",
	);
}

const characters = new Intl.Segmenter(undefined, { granularity: "grapheme" });

export function channelPreview(text: string, limit = 280) {
	if (text.length <= limit) return text;
	return text.slice(0, characters.segment(text).containing(limit)?.index ?? limit);
}

export function historyExcerpt(text: string) {
	const limit = 64_000;
	const lastOmitted = characters.segment(text).containing(text.length - limit - 1);
	if (!lastOmitted) return text;
	return `[Earlier messages omitted]\n${text.slice(lastOmitted.index + lastOmitted.segment.length)}`;
}

export function initialChannelTitle(text: string): string {
	const oneLine = text.replace(/\s+/g, " ").trim();
	if (oneLine.length <= 72) return oneLine;
	return `${channelPreview(oneLine, 69)}…`;
}

/** Open a workspace conversation, optionally importing a history or assigning a parent and execution machine. */
export type CreateChannelOptions = {
	openingRequest?: { id: string; hash: string; retainedOnFailure?: boolean };
	profileId?: string;
	history?: {
		key: string;
		text: string;
		turns?: {
			role: "user" | "assistant";
			content: string;
			createdAt: string;
			attachments?: AttachmentSummary[];
		}[];
		uploads?: StoredAttachment[];
	};
	allowedTools?: string[];
	helperOwner?: number;
	assignedDocument?: NonNullable<AgentContextValue["assignedDocument"]>;
	machine?: string;
	a2aContextId?: string;
	agentId: string;
	startedBy?: ChannelStarter;
	parentChannelId?: string | null;
	parentAgentId?: string | null;
	subagentRole?: string | null;
	depth?: number;
	readOnly?: boolean;
	opening?: string;
	provider?: string | null;
	modelId?: string | null;
	thinkingLevel?: ThinkingLevel | null;
	approvalMode?: ChannelSummary["approvalMode"];
};

/** Only a completed binding is a receipt. A deleted chat still has its original binding. */
export async function importedChannel(db: TomeDb, store: WorkspaceRuntime["store"], id: Conversation["id"]) {
	const context = await store.getState<AgentContextValue>(id, AgentContextState.namespace);
	if (!context?.channelId) return;
	const channel = await db.getChannelByRuntimeId(Number(id));
	if (channel?.id !== context.channelId) throw new HttpError(410, "This chat was deleted.");
	return channel;
}

export async function createChannel(host: ChannelHost, input: CreateChannelOptions): Promise<ChannelSummary> {
	let agent = await host.db.getAgent(
		input.agentId,
		host.db.isolateWorkspaces ? undefined : (input.parentChannelId ?? undefined),
	);
	if (!agent) throw new HttpError(404, "Choose an active profile or project.");
	if (agent.kind === "project" && !agent.profileId) {
		agent = bindProfile(agent, await host.db.getAgent(input.profileId ?? DEFAULT_AGENT_ID));
	}
	if (input.profileId && input.profileId !== (agent.profileId ?? agent.id))
		throw new HttpError(400, "Choose a valid profile.");
	requireActiveAgent(agent);

	const resolved = await host.auth.resolveModelRef({
		provider: input.provider ?? agent.provider,
		modelId: input.modelId ?? (input.provider && input.provider !== agent.provider ? null : agent.modelId),
		thinkingLevel: input.thinkingLevel ?? agent.thinkingLevel,
	});
	const opening = input.openingRequest && {
		idempotencyKey: `workspace:new:${input.openingRequest.id}`,
		metadata: { openingHash: input.openingRequest.hash },
	};
	if (!resolved && (input.provider || input.modelId)) {
		// A saved receipt can be recovered after disconnect. Never reserve a new key for an unavailable model.
		const retry = opening && (await host.workspace.store.getConversationIdByCreationKey(opening.idempotencyKey));
		if (!retry) throw unavailableModel();
	}

	const assigned = onMachine(host.db, agent, input.machine);
	const conv = await host.runtime.createConversation({
		...opening,
		...(input.history ? { idempotencyKey: input.history.key } : {}),
		agent: {
			cwd: assigned.workspaceDir,
			activeTools: restrictTools(
				await host.workspace.availableTools(
					assigned,
					Boolean(input.readOnly),
					(input.startedBy ?? "user") === "user",
				),
				input.allowedTools,
			),
			...(resolved
				? {
						model: { provider: resolved.provider, modelId: resolved.modelId },
						thinkingLevel: resolved.thinkingLevel,
					}
				: {}),
		},
	});

	if (opening) {
		const record = await host.workspace.store.getConversation(conv.id);
		if (record?.metadata?.openingHash !== opening.metadata.openingHash)
			throw new HttpError(409, "This request ID was already used for a different chat.");
		const existing = await host.db.getChannelByRuntimeId(Number(conv.id));
		const { channelId } = await conv.readState(AgentContextState);
		if (existing && channelId === existing.id) return existing;
		// An empty local opening can be rolled back. A retained chat disappears only on deletion.
		if (
			!existing &&
			((input.openingRequest?.retainedOnFailure && channelId) || (await host.workspace.store.latestEntryId(conv.id)))
		)
			throw new HttpError(410, "This chat was deleted.");
	}
	if (input.history) {
		const existing = await importedChannel(host.db, host.workspace.store, conv.id);
		if (existing) return existing;
		// The channel becomes visible before bindChannel can save its ID.
		if (input.readOnly)
			await conv.updateState(AgentContextState, (ctx) =>
				ctx.channelId ? ctx : { ...ctx, agentId: input.agentId, readOnly: true },
			);
		const timestamp = Date.now();
		await host.workspace.store.appendEntries(
			conv.id,
			[
				{
					kind: "workspace.user",
					timestamp,
					data: {
						displayText: input.history.text,
						...(input.history.turns ? { turns: input.history.turns } : {}),
					},
					model: [{ role: "user", content: input.history.text, timestamp }],
				},
			],
			{ idempotencyKey: input.history.key },
		);
	}
	return bindChannel(host, conv, agent, resolved, input);
}

export async function bindChannel(
	host: ChannelHost,
	conv: Conversation,
	agent: Agent,
	resolved: Awaited<ReturnType<AuthManager["resolveModelRef"]>>,
	input: CreateChannelOptions,
	tree?: Checkout,
) {
	const title = input.opening ? initialChannelTitle(input.opening) : null;
	const channel = await host.db.createChannel({
		...(input.history?.uploads !== undefined && { uploads: input.history?.uploads }),
		...(tree !== undefined && { tree }),
		runtimeConversationId: Number(conv.id),
		agentId: agent.id,
		profileId: agent.profileId ?? (agent.kind === "project" ? DEFAULT_AGENT_ID : agent.id),
		name: agent.name,
		opening: title,
		summary: title,
		startedBy: input.startedBy ?? "user",
		...(input.a2aContextId !== undefined && { a2aContextId: input.a2aContextId }),
		parentChannelId: input.parentChannelId ?? null,
		parentAgentId: input.parentAgentId ?? null,
		subagentRole: input.subagentRole ?? null,
		modelProvider: resolved?.provider ?? null,
		modelId: resolved?.modelId ?? null,
		thinkingLevel: resolved?.thinkingLevel ?? null,
		approvalMode: input.approvalMode ?? null,
	});

	host.streams.remember(channel.runtimeConversationId, channel.id);
	if (host.db.isolateWorkspaces)
		await conv.configure({ cwd: chatFolder(host.db.workspacesDir, channel.runtimeConversationId) });
	if ((await conv.readState(AgentContextState)).channelId !== channel.id)
		await conv.writeState(AgentContextState, {
			agentId: agent.id,
			channelId: channel.id,
			startedBy: input.startedBy ?? "user",
			depth: input.depth ?? 0,
			readOnly: Boolean(input.readOnly),
			...(input.machine ? { machine: input.machine } : {}),
			...(input.allowedTools ? { allowedTools: input.allowedTools } : {}),
			...(input.helperOwner ? { helperOwner: input.helperOwner } : {}),
			...(input.assignedDocument && { assignedDocument: input.assignedDocument }),
			...(input.subagentRole ? { subagentRole: input.subagentRole } : {}),
		});

	host.events.emit({ type: "channel.updated", channel });
	return channel;
}

export async function syncChannelConfig(host: ChannelHost, channelId: string): Promise<void> {
	const channel = await host.db.getChannel(channelId);
	if (!channel) return;
	const agent = await host.db.getAgent(channel.agentId, channel.id);
	if (!agent) return;
	const conv = await host.runtime.openConversation(conversationId(channel.runtimeConversationId));
	if (!conv) return;
	const resolved = await host.auth.resolveModelRef({
		provider: channel.modelProvider ?? agent.provider,
		modelId: channel.modelId ?? agent.modelId,
		thinkingLevel: channel.thinkingLevel ?? agent.thinkingLevel,
	});
	if (!resolved) return;
	const { machine } = await conv.readState(AgentContextState);
	await conv.configure({
		cwd: onMachine(host.db, agent, machine).workspaceDir,
		model: { provider: resolved.provider, modelId: resolved.modelId },
		thinkingLevel: resolved.thinkingLevel,
	});
}

export type ForkRequest = { id: string; device?: string };

function forkPermissions(channel: ChannelSummary, context: AgentContextValue) {
	return requestHash({
		agent: channel.agentId,
		profile: channel.profileId,
		approval: channel.approvalMode,
		machine: context.machine,
		readOnly: context.readOnly,
		tools: context.allowedTools?.toSorted(),
	});
}

export async function forkChannel(
	host: ChannelHost,
	channelId: string,
	atEntryNumber?: number,
	request?: ForkRequest,
): Promise<ChannelSummary> {
	const source = await host.db.getChannel(channelId);
	if (!source) throw new Error("Conversation not found.");
	const agent = await host.db.getAgent(source.agentId, source.id);
	if (!agent) throw new Error("Agent not found.");
	requireActiveAgent(agent);
	const conv = await host.runtime.openConversation(conversationId(source.runtimeConversationId));
	if (!conv) throw new Error("Underlying conversation record not found.");

	const context = await conv.readState(AgentContextState);
	const { readOnly, allowedTools, machine } = context;
	const assigned = onMachine(host.db, agent, machine);
	let targetId = atEntryNumber === 0 ? undefined : await forkBoundary(conv, atEntryNumber);
	const activeTools = restrictTools(await host.workspace.availableTools(assigned, readOnly, true), allowedTools);
	const key = request && `workspace:fork:${request.id}`;
	if (key) {
		// Pin the selected entry even if "latest" moves before the client receives its reply.
		const hash = requestHash({
			device: request.device,
			source: source.id,
			conversation: source.runtimeConversationId,
			atEntryNumber,
			permissions: forkPermissions(source, context),
			policy: agent.toolPolicy,
			workspace: assigned.workspaceDir,
			machine: assigned.projectMachine,
			tools: activeTools.toSorted(),
			subagents: agent.allowSubagents,
			delegation: agent.allowDelegation,
		});
		const receipt = await host.workspace.store.putMemo(key, { hash, target: targetId ?? null }, { ifAbsent: true });
		if (receipt.hash !== hash) throw new HttpError(409, "This request ID was already used for a different branch.");
		targetId = receipt.target ?? undefined;
	}
	const resolved = await host.auth.resolveModelRef({
		provider: source.modelProvider ?? agent.provider,
		modelId: source.modelId ?? agent.modelId,
		thinkingLevel: source.thinkingLevel ?? agent.thinkingLevel,
	});
	const options = {
		...(key && { idempotencyKey: key }),
		agent: {
			activeTools,
			cwd: assigned.workspaceDir,
			...(resolved
				? {
						model: { provider: resolved.provider, modelId: resolved.modelId },
						thinkingLevel: resolved.thinkingLevel,
					}
				: {}),
		},
	};
	const forkedConv =
		targetId === undefined ? await host.runtime.createConversation(options) : await conv.fork(targetId, options);
	if (key) {
		const previous = await forkedConv.readState(AgentContextState);
		if (previous.channelId) {
			const existing = await host.db.getChannelByRuntimeId(Number(forkedConv.id));
			if (!existing) throw new HttpError(410, "This branch was deleted.");
			if (
				existing.id !== previous.channelId ||
				existing.parentChannelId !== source.id ||
				existing.movedTo ||
				forkPermissions(existing, previous) !== forkPermissions(source, context)
			)
				throw new HttpError(409, "The branch assignment changed.");
			return existing;
		}
	}
	if (targetId === undefined) {
		return bindChannel(host, forkedConv, agent, resolved, {
			agentId: agent.id,
			...(machine !== undefined && { machine }),
			...(allowedTools !== undefined && { allowedTools }),
			readOnly,
			approvalMode: source.approvalMode,
			parentChannelId: source.id,
			parentAgentId: agent.id,
			...(atEntryNumber !== 0 && { opening: `${source.summary || source.opening || agent.name} (branch)` }),
		});
	}
	if (host.db.isolateWorkspaces)
		await forkedConv.configure({ cwd: chatFolder(host.db.workspacesDir, Number(forkedConv.id)) });
	const baseTitle = source.summary || source.opening || agent.name;
	const forkedChannel = await host.db.createChannel({
		runtimeConversationId: Number(forkedConv.id),
		profileId: source.profileId,
		agentId: agent.id,
		name: agent.name,
		summary: baseTitle.endsWith("(branch)") ? baseTitle : `${baseTitle} (branch)`,
		opening: source.opening,
		startedBy: "user",
		approvalMode: source.approvalMode,
		parentChannelId: source.id,
		parentAgentId: agent.id,
		modelProvider: resolved?.provider ?? source.modelProvider,
		modelId: resolved?.modelId ?? source.modelId,
		thinkingLevel: resolved?.thinkingLevel ?? source.thinkingLevel,
	});
	host.streams.remember(forkedChannel.runtimeConversationId, forkedChannel.id);
	await forkedConv.writeState(AgentContextState, {
		agentId: agent.id,
		channelId: forkedChannel.id,
		startedBy: "user",
		depth: 0,
		...(machine ? { machine } : {}),
		...(allowedTools ? { allowedTools } : {}),
		readOnly,
	});

	const { messages: forkedMessages } = await buildTranscript(host.db, forkedConv, forkedChannel.id);
	const lastMsg = [...forkedMessages].reverse().find((m) => m.content.trim().length > 0);
	const hydrated = lastMsg
		? ((await host.db.updateChannel(forkedChannel.id, {
				lastMessage: channelPreview(lastMsg.content),
				lastMessageRole: lastMsg.role,
				lastMessageAt: lastMsg.createdAt,
			})) ?? forkedChannel)
		: forkedChannel;

	host.events.emit({ type: "channel.updated", channel: hydrated });
	return hydrated;
}

export async function compactChannel(
	host: ChannelHost,
	channelId: string,
	instructions?: string,
): Promise<CompactionResult> {
	const channel = await host.db.getChannel(channelId);
	if (!channel) throw new Error("Conversation not found.");
	if (channel.movedTo) throw new Error(`Conversation transfer to ${channel.movedTo}. Open Devices to check delivery.`);
	const agent = await host.db.getAgent(channel.agentId, channel.id);
	if (!agent) throw new Error("Agent not found.");
	requireActiveAgent(agent);
	const conv = await host.runtime.openConversation(conversationId(channel.runtimeConversationId));
	if (!conv) throw new Error("Underlying conversation record not found.");
	const resolved = await host.auth.resolveModelRef({
		provider: channel.modelProvider ?? agent.provider,
		modelId: channel.modelId ?? agent.modelId,
		thinkingLevel: channel.thinkingLevel ?? agent.thinkingLevel,
	});
	if (!resolved) throw unavailableModel();
	const { machine } = await conv.readState(AgentContextState);
	await conv.configure({
		cwd: onMachine(host.db, agent, machine).workspaceDir,
		model: { provider: resolved.provider, modelId: resolved.modelId },
		thinkingLevel: resolved.thinkingLevel,
	});
	const outcome = await conv.compact(instructions);
	const fresh = await host.workspace.getChannelSummary(channelId);
	if (fresh) host.events.emit({ type: "channel.updated", channel: fresh });
	if (outcome.status === "completed") {
		return {
			status: outcome.value.status,
			...(outcome.value.error !== undefined && { error: outcome.value.error }),
		};
	}
	if (outcome.status === "failed") {
		return { status: "failed", error: outcome.error.message };
	}
	return { status: "failed", cancelled: true, error: outcome.reason || "Compaction cancelled." };
}
