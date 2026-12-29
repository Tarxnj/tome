import { prepareReview, reviewGrants, type ReviewGrants, type ReviewDelivery } from "../../git/server/agent-review.js";
import { onMachine } from "../../execution/server/remote-workspace.js";
import type { ExtensionHost } from "../../../src/extensions/host-context.js";
import { readContextSources } from "./context-sources.js";
import { prepareMessage } from "./prepare-message.js";
import { previousMessage, requestHash } from "./message-receipts.js";
import { restrictTools, AgentContextState, type AgentContextValue } from "../../../src/agent-context.js";
import {
	isManagementTool,
	type Builtin,
	type Agent,
	type ChannelSummary,
	type SendMessageInput,
	type GuestAuthor,
} from "@tome/shared";
import { configureAgent, conversationId } from "@tome/agent";
import type { ExecutionEnv } from "@tome/environments";
import { HttpError } from "@tome/kit/http";
import { channelPreview, initialChannelTitle, unavailableModel, type ChannelHost } from "./channel-lifecycle.js";

export const lastGuestRequestKey = "workspace.lastGuestRequest";
export type MessageOrigin = "user" | "automation" | { guest: GuestAuthor; authorize: () => Promise<unknown> };
export async function sendMessage(
	host: ChannelHost & {
		restartSubagent: ExtensionHost["restartSubagent"];
		disabled: ReadonlySet<Builtin>;
		remote: (agent: Agent, id: number) => Promise<ExecutionEnv | undefined>;
	},
	channelId: string,
	input: SendMessageInput,
	origin: MessageOrigin,
	requestId?: string,
	review?: ReviewDelivery,
) {
	const channel = await host.db.getChannel(channelId);
	if (!channel) throw new Error("Conversation not found.");
	if (channel.movedTo) throw new Error(`Conversation transfer to ${channel.movedTo}. Open Devices to check delivery.`);
	const guest = typeof origin === "object" ? origin.guest : undefined;
	const hash = input.requestId ? requestHash(review ?? input) : undefined;
	const previous = () =>
		requestId && hash
			? previousMessage(
					{ db: host.db, runtime: host.workspace },
					channel,
					requestId,
					hash,
					guest && { author: guest, content: input.content },
				)
			: undefined;
	const saved = await previous();
	if (saved) return saved;
	if (origin === "user" && host.streams.compaction(channelId)?.mode === "manual") {
		throw new HttpError(409, "Wait for context compaction to finish before sending.");
	}
	const agent = await host.db.getAgent(channel.agentId, channel.id);
	if (!agent) throw new Error("Agent not found.");
	if (agent.paused) throw new Error(`${agent.name} is paused. Resume the agent before sending messages.`);

	const conv = await host.runtime.openConversation(conversationId(channel.runtimeConversationId));
	if (!conv) throw new Error("Underlying conversation record not found.");
	host.streams.remember(channel.runtimeConversationId, channel.id);

	const provider = channel.modelProvider ?? agent.provider;
	const resolved = await host.auth.resolveModelRef({
		provider: input.provider ?? provider,
		modelId:
			input.modelId ?? (input.provider && input.provider !== provider ? null : (channel.modelId ?? agent.modelId)),
		thinkingLevel: input.thinkingLevel ?? channel.thinkingLevel ?? agent.thinkingLevel,
	});
	if (!resolved) throw unavailableModel();

	const currentCtx = await conv.readState(AgentContextState);
	const assigned = onMachine(host.db, agent, currentCtx.machine);
	const permitted = restrictTools(
		await host.workspace.availableTools(
			assigned,
			currentCtx.readOnly,
			channel.startedBy === "user",
			currentCtx.assignedDocument,
			channel.id,
		),
		currentCtx.allowedTools,
	);
	const config = {
		cwd: assigned.workspaceDir,
		activeTools: origin === "user" ? permitted : permitted.filter((name) => !isManagementTool(name)),
		model: { provider: resolved.provider, modelId: resolved.modelId },
		thinkingLevel: resolved.thinkingLevel,
	};

	if (
		review &&
		(origin !== "user" ||
			assigned.id !== review.project ||
			assigned.workspaceDir !== review.folder ||
			!permitted.includes("git_review"))
	)
		throw new HttpError(403, "Use a private local project chat with Read files and Git review enabled.");
	const feedback = review && (await prepareReview(host.db, channelId, review));
	const { draft, attachments, displayPreview, contextTools } = await prepareMessage({
		db: host.db,
		channel,
		agent: assigned,
		ctx: currentCtx,
		input: feedback ? { ...input, content: feedback.display } : input,
		...(feedback && { reviewContext: feedback.content }),
		owner: origin === "user",
		...(guest !== undefined && { guest }),
		...(requestId !== undefined && { requestId }),
		...(hash && { requestHash: hash }),
		skills: !host.disabled.has("skills"),
		permitted,
		readSources: (refs) =>
			readContextSources(
				host,
				channelId,
				refs,
				host.auth.models.getModel(resolved.provider, resolved.modelId)?.input.includes("image") ?? false,
			),
		files: !review && origin === "user" && !host.disabled.has("files"),
		remote: () => host.remote(agent, channel.runtimeConversationId),
	});
	// Keep only tools available both before and after asynchronous context resolution.
	if (contextTools) config.activeTools = restrictTools(config.activeTools, contextTools);
	const now = new Date().toISOString();
	if (typeof origin === "object") await origin.authorize();
	let fresh = false;
	const submission = await conv.submitWithState(draft, async (tx) => {
		await configureAgent(tx, conv.id, config);
		await tx.updateState<AgentContextValue>(
			conv.id,
			AgentContextState.namespace,
			(state) => ({
				...(state ?? currentCtx),
				agentId: agent.id,
				channelId: channel.id,
				startedBy: channel.startedBy,
			}),
			{ forkPolicy: AgentContextState.forkPolicy },
		);
		if (review && feedback) {
			const id = review.action.review;
			await tx.updateState<ReviewGrants>(
				conv.id,
				reviewGrants.namespace,
				(state) => ({ ...state, [id]: { ...state?.[id], ...feedback.grants } }),
				{ forkPolicy: reviewGrants.forkPolicy },
			);
		}
		if (guest) await tx.putState(conv.id, lastGuestRequestKey, guest, { forkPolicy: "initial" });
		fresh = true;
	});
	// A repeated admission must not replace a newer answer in the sidebar.
	const receipt = { runId: submission.runId ?? null, submissionId: submission.id };
	if (!fresh) return (await previous()) ?? { channel, ...receipt };
	if (origin === "user" && channel.startedBy === "subagent")
		await host
			.restartSubagent(channel)
			.catch(() => process.emitWarning("Could not refresh the helper after sending."));
	if (!submission.runId) host.events.emit({ type: "queue.updated", channelId });

	// Admission is durable. Retrying the message to fix a sidebar failure could run it twice.
	for (const att of attachments) {
		if (att.channelId === null) {
			await host.db
				.linkUpload(att.id, channel.id)
				.catch(() => process.emitWarning("Could not list the accepted upload in Files."));
		}
	}

	let updated: ChannelSummary | undefined;
	try {
		await host.db.updateChannel(channel.id, {
			initialTitle: initialChannelTitle(displayPreview),
			lastMessage: channelPreview(displayPreview),
			lastMessageRole: "user",
			lastMessageAt: now,
			...(guest ? {} : { lastReadAt: now }),
			modelProvider: resolved.provider,
			modelId: resolved.modelId,
			thinkingLevel: resolved.thinkingLevel,
		});

		updated = await host.workspace.getChannelSummary(channel.id);
	} catch {
		process.emitWarning("Could not refresh the conversation summary after sending.");
	}
	if (updated) host.events.emit({ type: "channel.updated", channel: updated });
	return { channel: updated ?? channel, ...receipt };
}
