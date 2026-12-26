import type { Context } from "@tome/spine/context";
import type { ConversationId } from "../conversations/record-ids.ts";
import { clearCommittedProgress, type ActivityHost } from "../runtime/activity-host.ts";
import type { ToolHookCall } from "./tool-execution.ts";

export function nestedToolParent(parent: ToolHookCall["parent"], conversationRunId: string) {
	if (!parent) return {};
	return {
		parentRunId: parent.runId,
		parentCallId: parent.callId,
		...(conversationRunId !== parent.runId && { conversationRunId }),
	};
}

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

export async function nestedRunIds(
	host: ActivityHost,
	conversationId: ConversationId,
	runId: string,
	memoStepKey: string,
	context: Context,
): Promise<readonly string[]> {
	const children = await host.store.getState<string[]>(
		conversationId,
		namespace(runId, memoStepKey),
		undefined,
		context,
	);
	return children ?? [];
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
	const children = await nestedRunIds(host, conversationId, runId, memoStepKey, context);
	const results = await Promise.allSettled(
		children.map(async (childRunId) => {
			const result = await engine.cancelRun(childRunId, "Parent tool call ended");
			if (result !== "not_found") await engine.waitForRun(childRunId, context.abortSignal);
			await clearCommittedProgress(host, conversationId, childRunId, undefined, context);
			await forgetNestedRun(host, conversationId, runId, memoStepKey, childRunId, context);
		}),
	);
	const failures: unknown[] = [];
	for (const result of results) if (result.status === "rejected") failures.push(result.reason);
	if (failures.length === 1) throw failures[0];
	if (failures.length) throw new AggregateError(failures, "Failed to cancel nested runs");
}
