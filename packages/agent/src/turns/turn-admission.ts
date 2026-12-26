import { withoutAbortSignal, type Context } from "@tome/spine/context";
import type { DurableEngine, StartRunOptions } from "@tome/core/engine";
import { notifySettledSubmissions } from "../runtime/submission-notifications.ts";
import { isEngineInterruption } from "../execution/interruption.ts";
import { AGENT_LOOP_ID, type AgentLoopInput } from "../execution/workflow-steps.ts";
import type { ActivityHost } from "../runtime/activity-host.ts";
import type { ConversationStore, SettleRunOptions, SettleRunResult } from "../store/conversation-store.ts";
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

export async function tryContinuation(
	store: ConversationStore,
	id: ConversationId,
	options: SettleRunOptions,
	context: Context,
): Promise<SettleRunResult | undefined> {
	if (options.continuation === undefined || !store.transaction) return;
	const blocked = new Error("Queued input takes precedence");
	try {
		return await store.transaction(async (tx) => {
			const result = await tx.store.settleRun(id, options, context);
			// A veto would settle the answer. Roll it back while owned work is still pending.
			if (!result.continued) throw blocked;
			return result;
		});
	} catch (error) {
		if (error !== blocked) throw error;
		return undefined;
	}
}

export async function settleConversationTurn(
	host: ActivityHost,
	id: ConversationId,
	options: SettleRunOptions,
	context: Context,
	trace?: Readonly<Record<string, string>>,
): Promise<{ settled: SettleRunResult; nextRunId?: string }> {
	const { store, engine } = host;
	const owner = store.listOwnedConversations ? (await store.getConversation(id, context))?.ownerRunId : undefined;
	if (owner === undefined) {
		const settled = await store.settleRun(id, options, context);
		await publishSettlement(host, id, settled, context);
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
					}
					return result;
				})
			: await store.settleRun(id, options, context);
	if (settled.nextRun && !dispatched) {
		await engine.startRunForOwner(owner, conversationRun(id, settled.nextRun.runId, trace));
	}
	await publishSettlement(host, id, settled, context);
	if (settled.nextRun) {
		const { runId } = settled.nextRun;
		const cleanup = withoutAbortSignal(context);
		try {
			await confirmTurnDispatch(host, id, runId, cleanup);
		} catch (error) {
			if (isEngineInterruption(error)) throw error;
			host.report(error, { kind: "run_error", conversationId: id, runId }, cleanup);
		}
	}
	return { settled };
}

export async function publishSettlement(
	host: ActivityHost,
	conversationId: ConversationId,
	settled: SettleRunResult,
	context: Context,
): Promise<void> {
	if (settled.appendedEntries && settled.appendedEntries.length > 0) {
		if (settled.appendedEntries.some((entry) => entry.head !== undefined)) host.contextCache.delete(conversationId);
		host.stream.publish({ type: "entry_appended", conversationId, entries: settled.appendedEntries });
	}
	for (const submission of settled.settled) {
		host.stream.publish({ type: "submission_settled", conversationId, submission });
	}
	if (settled.nextRun?.entry) {
		const nextEntries = settled.nextRun.entries ?? [settled.nextRun.entry];
		if (nextEntries.some((entry) => entry.head !== undefined)) host.contextCache.delete(conversationId);
		host.stream.publish({
			type: "entry_appended",
			conversationId,
			entries: nextEntries,
		});
	}
	await notifySettledSubmissions(host, settled.settled, context);
}

export async function confirmTurnDispatch(
	host: ActivityHost,
	id: ConversationId,
	runId: string,
	context: Context,
): Promise<void> {
	const engine: Pick<DurableEngine, "getRun" | "getRunRecord"> | undefined = host.engine;
	const record = await engine?.getRunRecord?.(runId);
	const status = record?.candidateOutcome?.status ?? record?.status ?? (await engine?.getRun(runId))?.status;
	if (status !== "cancelled") {
		await host.store.acknowledgeRunDispatch?.(id, runId, context);
		return;
	}
	const active = await host.store.getActiveRun(id, context);
	if (active?.runId !== runId) return;
	const settlement = { status: "unanswered", reason: "aborted" } as const;
	const settled = await host.store.settleRun(
		id,
		{ runId, settlement, afterFailedRun: "withdraw", now: host.now() },
		context,
	);
	if (settled.settled.length === 0) return;
	await publishSettlement(host, id, settled, context);
	host.stream.publish({
		type: "run_end",
		conversationId: id,
		runId,
		summary: {
			runId,
			...settlement,
			...(active.firstEntryId === undefined ? {} : { firstEntryId: active.firstEntryId }),
			turns: active.turn,
		},
	});
}
