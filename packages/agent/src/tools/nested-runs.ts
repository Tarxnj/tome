import type { Context } from "@tome/core/context";
import type { ConversationId } from "../conversations/record-ids.ts";
import type { ActivityHost } from "../runtime/activity-host.ts";

function namespace(runId: string, memoStepKey: string): string {
	return `tome.tool.children:${runId}:${memoStepKey}`;
}

export async function recordNestedRun(
	host: ActivityHost,
	conversationId: ConversationId,
	runId: string,
	memoStepKey: string,
	childRunId: string,
	context: Context,
): Promise<void> {
	await host.store.updateState<string[]>(
		conversationId,
		namespace(runId, memoStepKey),
		(current) => [...new Set([...(current ?? []), childRunId])],
		{ forkPolicy: "initial" },
		context,
	);
}

export async function forgetNestedRun(
	host: ActivityHost,
	conversationId: ConversationId,
	runId: string,
	memoStepKey: string,
	childRunId: string,
	context: Context,
): Promise<void> {
	await host.store.updateState<string[]>(
		conversationId,
		namespace(runId, memoStepKey),
		(current) => (current ?? []).filter((id) => id !== childRunId),
		{ forkPolicy: "initial" },
		context,
	);
}

export async function cancelNestedRuns(
	host: ActivityHost,
	conversationId: ConversationId,
	runId: string,
	memoStepKey: string,
	context: Context,
): Promise<void> {
	const engine = host.engine;
	if (!engine) return;
	const children = await host.store.getState<string[]>(
		conversationId,
		namespace(runId, memoStepKey),
		undefined,
		context,
	);
	const results = await Promise.allSettled(
		(children ?? []).map(async (childRunId) => {
			const result = await engine.cancelRun(childRunId, "Parent tool call ended");
			if (result !== "not_found") await engine.waitForRun(childRunId, context.abortSignal);
			await forgetNestedRun(host, conversationId, runId, memoStepKey, childRunId, context);
		}),
	);
	const rejected = results.filter((result): result is PromiseRejectedResult => result.status === "rejected");
	if (rejected.length === 1 && rejected[0]) throw rejected[0].reason;
	if (rejected.length > 1) {
		throw new AggregateError(
			rejected.map((result) => result.reason),
			"Failed to cancel nested runs",
		);
	}
}
