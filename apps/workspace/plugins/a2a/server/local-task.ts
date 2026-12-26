import type { AgentRuntime, SettledSubmissionRecord, SubmissionRecord, SubmissionSettlement } from "@tome/agent";
import { BACKGROUND_CONTEXT, withCancel } from "@tome/spine/context";
import { settledMessage } from "../../chat/server/message-receipts.js";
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
	host: Pick<WorkspaceRuntime, "createChannel" | "deleteChannel" | "sendMessage">,
	db: TomeDb,
	runtime: Pick<AgentRuntime, "submission" | "store">,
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

	const approval = Promise.withResolvers<undefined>();
	const notify = () => approval.resolve(undefined);
	const listeners = waiters.get(channel.id) ?? [];
	listeners.push(notify);
	waiters.set(channel.id, listeners);
	const watch = withCancel(BACKGROUND_CONTEXT);
	let admitted = false;
	let completed: SettledSubmissionRecord | undefined;
	try {
		const receipt = await host.sendMessage(
			channel.id,
			{
				content: input.prompt,
				...(input.skillSlug !== undefined && { skillSlug: input.skillSlug }),
			},
			"a2a",
		);
		admitted = true;
		if (input.returnImmediately)
			return { channelId: channel.id, state: "working", output: "", pendingApprovalIds: [] };
		const submission = await runtime.submission(receipt.submissionId);
		if (!submission) throw new Error("The submitted task is unavailable.");
		completed = await Promise.race([submission.wait(watch.context), approval.promise]);
	} catch (error) {
		if (createdFresh && !admitted) {
			await host
				.deleteChannel(channel.id)
				.catch(() => process.emitWarning("Could not remove a failed conversation."));
		}
		throw error;
	} finally {
		watch.cancel();
		const index = listeners.indexOf(notify);
		if (index !== -1) listeners.splice(index, 1);
		if (!listeners.length && waiters.get(channel.id) === listeners) waiters.delete(channel.id);
	}
	const task = { channelId: channel.id, output: "", pendingApprovalIds: [] };
	if ((await db.a2aTaskInfo(channel.id))?.canceled) return { ...task, state: "canceled" };
	if (!completed) {
		const pending = await db.approvals.list({ channelId: channel.id, status: "pending" });
		return {
			...task,
			state: pending.length ? "input-required" : "working",
			pendingApprovalIds: pending.map((a) => a.id),
		};
	}
	return taskReply(runtime.store, channel.id, completed.conversationId, completed.settlement);
}

export async function taskReply(
	store: AgentRuntime["store"],
	channelId: string,
	conversation: SubmissionRecord["conversationId"],
	result: SubmissionSettlement,
): Promise<LocalResult> {
	const reply = await settledMessage(store, conversation, result);
	const task = { channelId, output: "", pendingApprovalIds: [] };
	if (reply.status === "aborted") return { ...task, state: "canceled" };
	if (reply.status === "error") return { ...task, state: "failed", error: reply.content };
	return { ...task, state: "completed", output: reply.content };
}
