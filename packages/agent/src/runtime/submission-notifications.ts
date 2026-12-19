import { withoutAbortSignal, type Context } from "@tome/core/context";
import { copyJson } from "@tome/core/json";
import { isEngineInterruption } from "../execution/interruption.ts";
import {
	SUBMISSION_SETTLED_SIGNAL,
	type SettledSubmissionRecord,
	type SubmissionSettledSignal,
} from "../conversations/conversation-records.ts";
import type { ActivityHost } from "./activity-host.ts";

export async function notifySettledSubmissions(
	host: Pick<ActivityHost, "engine" | "store" | "report">,
	submissions: readonly SettledSubmissionRecord[],
	context: Context,
): Promise<void> {
	const engine = host.engine;
	if (!engine?.sendSignal) return;
	const deliveryContext = withoutAbortSignal(context);
	let interruption: unknown;
	for (const submission of submissions) {
		const notify = submission.draft.notify;
		if (!notify) continue;
		const signal = notify.signal ?? SUBMISSION_SETTLED_SIGNAL;
		try {
			const record: SubmissionSettledSignal = {
				id: submission.id,
				conversationId: submission.conversationId,
				type: submission.type,
				status: submission.status,
				settlement: submission.settlement,
				createdAt: submission.createdAt,
				...(submission.requestId === undefined ? {} : { requestId: submission.requestId }),
				...(submission.entryId === undefined ? {} : { entryId: submission.entryId }),
				...(submission.runId === undefined ? {} : { runId: submission.runId }),
			};
			const payload = copyJson(record, { omitUndefinedProperties: true });
			if (!engine.buffersSignals) {
				await host.store.saveSignal(notify.runId, signal, notify.key, payload, deliveryContext);
			}
			await engine.sendSignal({
				runId: notify.runId,
				signal,
				key: notify.key,
				payload: payload,
			});
		} catch (error) {
			if (isEngineInterruption(error)) {
				interruption ??= error;
				continue;
			}
			host.report(
				error,
				{ kind: "run_error", conversationId: submission.conversationId, runId: notify.runId },
				deliveryContext,
			);
		}
	}
	if (interruption !== undefined) throw interruption;
}
