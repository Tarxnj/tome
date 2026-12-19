import { submissionId } from "@tome/agent";
import type { ChannelSummary } from "@tome/shared";
import type { AppContext } from "../../../src/extensions/app-registry.js";
import { HttpError } from "../../../src/http/http-body.js";
import { sha256Hex } from "../../../src/security.js";
import { messageText } from "./transcript.js";

export function requestHash(body: object) {
	return sha256Hex(JSON.stringify(body, Object.keys(body).sort()));
}

export async function previousMessage(
	{ db, runtime }: Pick<AppContext, "db" | "runtime">,
	channel: ChannelSummary,
	key: string,
	hash: string,
) {
	const row = await db.sqlite.get<{ id: number }>(
		"SELECT id FROM tome_submissions WHERE conversation_id = ? AND request_id = ?",
		channel.runtimeConversationId,
		key,
	);
	if (!row) return;
	const record = await runtime.store.getSubmission(submissionId(row.id));
	const data = record?.draft.type === "input" && record.draft.entry?.data;
	if (!record || !data || typeof data !== "object" || !("requestHash" in data) || data.requestHash !== hash)
		throw new HttpError(409, "This request ID was already used for a different message.");
	return { channel, submissionId: record.id, runId: record.runId ?? null };
}

export async function messageResult(
	{ db, runtime }: Pick<AppContext, "db" | "runtime">,
	channelId: string,
	id: number,
) {
	const channel = await db.getChannel(channelId);
	const store = runtime.store;
	if (!channel || !Number.isSafeInteger(id) || id < 1) throw new HttpError(404, "Message not found.");
	const record = await store.getSubmission(submissionId(id));
	if (!record || record.conversationId !== channel.runtimeConversationId || record.type !== "input")
		throw new HttpError(404, "Message not found.");
	const result = record.settlement;
	if (!result) {
		const approvals = await db.listApprovals({ channelId, status: "pending" });
		const waiting = (await db.listSubagents(channelId))
			.filter((task) => task.status === "waiting_approval")
			.map((task) => task.childChannelId);
		if (approvals.length || waiting.length) return { status: "approval", approvals, waiting };
		return { status: "running" };
	}
	if (result.status === "unanswered") return { status: "error", content: result.error || result.reason };
	const entry =
		result.answerEntryId === undefined
			? undefined
			: await store.getEntry(record.conversationId, result.answerEntryId);
	const answer = entry?.model?.find((m) => m.role === "assistant");
	if (!answer || answer.stopReason === "aborted" || answer.stopReason === "error" || answer.errorMessage)
		return { status: "error", content: answer?.errorMessage || "No assistant response." };
	return { status: "done", content: messageText(answer) };
}
