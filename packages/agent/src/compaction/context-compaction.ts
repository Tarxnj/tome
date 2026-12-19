import { withCleanup } from "../execution/cleanup.ts";
import { isEngineControlError } from "../execution/interruption.ts";
import type { WorkflowContext, WorkflowDefinition } from "@tome/core/engine";
import {
	CONTEXT_COMPACTION_ID,
	type AgentActivityMap,
	type ContextCompactionInput,
	type ContextCompactionOutput,
} from "../execution/workflow-steps.ts";

export const contextCompaction: WorkflowDefinition<ContextCompactionInput, ContextCompactionOutput, AgentActivityMap> =
	{
		name: CONTEXT_COMPACTION_ID,
		version: 1,
		async run(
			wf: WorkflowContext<AgentActivityMap>,
			input: ContextCompactionInput,
		): Promise<ContextCompactionOutput> {
			let failEmitted = false;
			try {
				const selection = await wf.step("select", "compaction.select", input, { retry: { maxAttempts: 1 } });
				if (selection.kind === "skip") return { status: "skipped" };
				if (selection.kind === "error") return { status: "failed", error: selection.error };
				if (selection.kind === "done") {
					if (selection.entryId !== undefined) return { status: "compacted", entryId: selection.entryId };
					if (selection.submissionId !== undefined)
						return { status: "queued", submissionId: selection.submissionId };
					return { status: "skipped" };
				}

				let summary: string | undefined;
				let lastError: string | undefined;
				const maxAttempts = selection.retry.enabled ? selection.retry.maxRetries + 1 : 1;

				for (let attempt = 1; attempt <= maxAttempts; attempt++) {
					const res = await wf.step(
						`summarize:${attempt}`,
						"compaction.summarize",
						{
							conversationId: input.conversationId,
							reason: input.reason,
							tailEntryId: selection.tailEntryId,
							firstKeptEntryId: selection.firstKeptEntryId,
							modelProvider: selection.modelProvider,
							modelId: selection.modelId,
							...(input.instructions === undefined ? {} : { instructions: input.instructions }),
							attempt,
						},
						{ retry: { maxAttempts: 1 } },
					);
					if (res.kind === "ok") {
						summary = res.summary;
						break;
					}
					lastError = res.error;
					if (res.kind === "retryable_error" && attempt < maxAttempts) {
						await wf.sleepUntil(`retry:${attempt}`, res.retryAt);
						continue;
					}
					break;
				}

				if (summary === undefined) {
					const error = lastError ?? "Compaction failed";
					await wf.step(
						"fail",
						"compaction.fail",
						{ conversationId: input.conversationId, reason: input.reason, error },
						{ retry: { maxAttempts: 1 } },
					);
					failEmitted = true;
					return { status: "failed", error };
				}

				const committed = await wf.step(
					"commit",
					"compaction.commit",
					{
						conversationId: input.conversationId,
						reason: input.reason,
						blocking: input.blocking,
						firstKeptEntryId: selection.firstKeptEntryId,
						expectedHead: selection.expectedHead,
						summary,
					},
					{ retry: { maxAttempts: 1 } },
				);

				if (committed.entryId !== undefined) return { status: "compacted", entryId: committed.entryId };
				if (committed.submissionId !== undefined) return { status: "queued", submissionId: committed.submissionId };
				return { status: "skipped" };
			} catch (error) {
				if (isEngineControlError(error) || failEmitted) {
					throw error;
				}
				const message = wf.signal.aborted
					? "Compaction aborted"
					: error instanceof Error
						? error.message
						: String(error);
				await withCleanup(wf, async (wf) => {
					await wf.step(
						"fail:unhandled",
						"compaction.fail",
						{ conversationId: input.conversationId, reason: input.reason, error: message },
						{ retry: { maxAttempts: 1 } },
					);
				});
				throw error;
			}
		},
	};
