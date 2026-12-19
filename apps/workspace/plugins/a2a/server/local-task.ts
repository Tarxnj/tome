import { conversationId, type AgentRuntime, type ToolRegistration } from "@tome/agent";
import type { WorkspaceRuntime } from "../../../src/workspace-runtime.js";
import type { TomeDb } from "../../../src/storage/database.js";
export type LocalTask = {
	agentId: string;
	prompt: string;
	skillSlug?: string | null;
	existingChannelId?: string;
	contextId?: string;
	returnImmediately?: boolean;
	depth?: number;
};
type LocalResult = {
	channelId: string;
	state: "completed" | "input-required" | "failed" | "canceled" | "working";
	output: string;
	error?: string;
	pendingApprovalIds: string[];
};
export async function runLocalTask(
	host: Pick<WorkspaceRuntime, "createChannel" | "deleteChannel" | "getChannelDetail" | "sendMessage">,
	db: TomeDb,
	runtime: AgentRuntime<ToolRegistration>,
	waiters: Map<string, Array<(approvalId: string) => void>>,
	input: LocalTask,
): Promise<LocalResult> {
	const createdFresh = !input.existingChannelId;
	const channel = input.existingChannelId
		? await db.getChannel(input.existingChannelId)
		: await host.createChannel({
				agentId: input.agentId,
				startedBy: "a2a",
				...(input.contextId !== undefined && { a2aContextId: input.contextId }),
				depth: input.depth ?? 0,
				opening: input.prompt,
			});
	if (!channel) {
		throw new Error("Conversation not found.");
	}

	let parked = false;
	let resolveParked: (() => void) | null = null;
	const waiter = () => {
		parked = true;
		resolveParked?.();
	};
	const parkedPromise = new Promise<void>((resolve) => {
		resolveParked = resolve;
		const list = waiters.get(channel.id) ?? [];
		list.push(waiter);
		waiters.set(channel.id, list);
	});

	try {
		await host.sendMessage(
			channel.id,
			{
				content: input.prompt,
				...(input.skillSlug !== undefined && { skillSlug: input.skillSlug }),
			},
			"automation",
		);
		if (input.returnImmediately)
			return { channelId: channel.id, state: "working", output: "", pendingApprovalIds: [] };
		const conv = await runtime.openConversation(conversationId(channel.runtimeConversationId));
		if (conv) {
			await Promise.race([conv.waitForIdle(), parkedPromise]);
		}
	} catch (error) {
		if (createdFresh) {
			await host
				.deleteChannel(channel.id)
				.catch(() => process.emitWarning("Could not remove a failed conversation."));
		}
		throw error;
	} finally {
		const list = waiters.get(channel.id);
		if (list) {
			const filtered = list.filter((fn) => fn !== waiter);
			if (filtered.length === 0) waiters.delete(channel.id);
			else waiters.set(channel.id, filtered);
		}
	}

	if ((await db.a2aTaskInfo(channel.id))?.canceled) {
		return {
			channelId: channel.id,
			state: "canceled",
			output: "",
			pendingApprovalIds: [],
		};
	}

	const detail = await host.getChannelDetail(channel.id);
	const pendingIds = detail?.pendingApprovals.map((a) => a.id) ?? [];
	if (parked || pendingIds.length > 0) {
		return {
			channelId: channel.id,
			state: "input-required",
			output: "",
			pendingApprovalIds: pendingIds,
		};
	}
	const lastAssistant = detail?.messages.findLast((m) => m.role === "assistant" && !m.isCompaction);
	if (lastAssistant?.stopReason === "aborted") {
		return {
			channelId: channel.id,
			state: "canceled",
			output: "",
			pendingApprovalIds: [],
		};
	}
	if (lastAssistant?.errorMessage) {
		return {
			channelId: channel.id,
			state: "failed",
			output: lastAssistant.content || "",
			error: lastAssistant.errorMessage,
			pendingApprovalIds: [],
		};
	}
	return {
		channelId: channel.id,
		state: "completed",
		output: lastAssistant?.content || detail?.channel.lastMessage || "",
		pendingApprovalIds: [],
	};
}
