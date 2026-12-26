import { withoutAbortSignal, type Context } from "@tome/spine/context";
import { copyJson } from "@tome/spine/json";
import { isEngineInterruption } from "../execution/interruption.ts";
import {
	SUBMISSION_SETTLED_SIGNAL,
	type SettledSubmissionRecord,
	type SubmissionSettledSignal,
} from "../conversations/conversation-records.ts";
import { sendBufferedSignal } from "./signal-delivery.ts";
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
			const request = { runId: notify.runId, signal, key: notify.key, payload };
			if (engine.buffersSignals || (engine.validatesSignals && !engine.supportsSignalBufferCallback)) {
				await engine.sendSignal(request);
				continue;
			}
			const send = engine.sendSignal.bind(engine);
			await sendBufferedSignal(host.store, request, deliveryContext, async (buffer) => {
				if (engine.validatesSignals) return send({ ...request, buffer });
				if ((await buffer(payload)) === "duplicate") return "duplicate";
				return send(request);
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
