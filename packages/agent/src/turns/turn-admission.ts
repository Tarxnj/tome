import type { Context } from "@tome/core/context";
import type { StartRunOptions } from "@tome/core/engine";
import { AGENT_LOOP_ID, type AgentLoopInput } from "../execution/workflow-steps.ts";
import type { ActivityHost } from "../runtime/activity-host.ts";
import type { SettleRunOptions, SettleRunResult } from "../store/conversation-store.ts";
import type { ConversationId } from "../conversations/record-ids.ts";

export function conversationRun(
	id: ConversationId,
	runId: string,
	trace?: Readonly<Record<string, string>>,
): StartRunOptions<AgentLoopInput> {
	return {
		runId,
		workflow: AGENT_LOOP_ID,
		concurrencyKey: `conversation:${id}`,
		input: { conversationId: id, answerBoundaryVersion: 2 },
		...(trace === undefined ? {} : { trace }),
	};
}

export async function settleConversationTurn(
	host: Pick<ActivityHost, "store" | "engine">,
	id: ConversationId,
	options: SettleRunOptions,
	context: Context,
	trace?: Readonly<Record<string, string>>,
): Promise<{ settled: SettleRunResult; nextRunId?: string }> {
	const { store, engine } = host;
	const owner = store.listOwnedConversations ? (await store.getConversation(id, context))?.ownerRunId : undefined;
	if (owner === undefined) {
		const settled = await store.settleRun(id, options, context);
		return settled.nextRun ? { settled, nextRunId: settled.nextRun.runId } : { settled };
	}
	if (!engine?.startRunForOwner) throw new Error("This engine cannot run work in a task-owned conversation");
	const stage = engine.startRunForOwnerInTransaction?.bind(engine);
	let dispatched = false;
	const settled =
		stage && store.transaction
			? await store.transaction(async (tx) => {
					const result = await tx.store.settleRun(id, options, context);
					if (result.nextRun) {
						dispatched = await stage(tx.scope, owner, conversationRun(id, result.nextRun.runId, trace));
						if (dispatched) await tx.store.acknowledgeRunDispatch?.(id, result.nextRun.runId);
					}
					return result;
				})
			: await store.settleRun(id, options, context);
	if (settled.nextRun && !dispatched) {
		await engine.startRunForOwner(owner, conversationRun(id, settled.nextRun.runId, trace));
		await store.acknowledgeRunDispatch?.(id, settled.nextRun.runId);
	}
	return { settled };
}
