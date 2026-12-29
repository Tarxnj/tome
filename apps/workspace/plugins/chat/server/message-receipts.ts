import { type AgentRuntime, type SubmissionRecord, type SubmissionSettlement, submissionId } from "@tome/agent";
import { type ChannelSummary, type GuestAuthor, GuestAuthorSchema } from "@tome/shared";
import { Check } from "typebox/value";
import type { AppContext } from "../../../src/extensions/app-registry.js";
import { HttpError } from "@tome/kit/http";
import { stringifyOrderedJson } from "@tome/kit/json";
import { sha256Hex } from "../../../src/security.js";
import { messageText } from "./transcript.js";

export function requestHash(body: Record<string, unknown>) {
	return sha256Hex(stringifyOrderedJson(body, { omitUndefinedProperties: true }));
}

type GuestInput = { author: GuestAuthor; content: string };

function matchesInput(record: SubmissionRecord, key: string, hash: string, guest?: GuestInput) {
	const { draft } = record;
	if (draft.type !== "input" || draft.requestId !== key || draft.entry?.kind !== "workspace.user") return false;
	const data = draft.entry.data;
	if (!data || typeof data !== "object") return false;
	if ("requestHash" in data) return data.requestHash === hash;

	// The key identifies the invitation and nonce. Older guest receipts stored only the trimmed text and delivery.
	return (
		guest !== undefined &&
		"displayText" in data &&
		data.displayText === guest.content.trim() &&
		"guest" in data &&
		Check(GuestAuthorSchema, data.guest) &&
		data.guest.name === guest.author.name &&
		data.guest.delivery === guest.author.delivery &&
		draft.whenBusy === guest.author.delivery
	);
}

export async function previousMessage(
	{ db, runtime }: { db: AppContext["db"]; runtime: Pick<AppContext["runtime"], "store"> },
	channel: ChannelSummary,
	key: string,
	hash: string,
	guest?: GuestInput,
) {
	const row = await db.sqlite.get<{ id: number }>(
		"SELECT id FROM tome_submissions WHERE conversation_id = ? AND request_id = ?",
		channel.runtimeConversationId,
		key,
	);
	if (!row) return;
	const record = await runtime.store.getSubmission(submissionId(row.id));
	if (
		!record ||
		record.conversationId !== channel.runtimeConversationId ||
		record.requestId !== key ||
		!matchesInput(record, key, hash, guest)
	)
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
		const approvals = await db.approvals.list({ channelId, status: "pending" });
		const waiting = (await db.listSubagents(channelId))
			.filter((task) => task.status === "waiting_approval")
			.map((task) => task.childChannelId);
		if (approvals.length || waiting.length) return { status: "approval", approvals, waiting };
		return { status: "running" };
	}
	const reply = await settledMessage(store, record.conversationId, result);
	return { status: reply.status === "done" ? "done" : "error", content: reply.content };
}

export async function settledMessage(
	store: AgentRuntime["store"],
	conversation: SubmissionRecord["conversationId"],
	result: SubmissionSettlement,
): Promise<{ status: "done" | "error" | "aborted"; content: string }> {
	if (result.status === "unanswered")
		return { status: result.reason === "aborted" ? "aborted" : "error", content: result.error || result.reason };
	const entry =
		result.answerEntryId === undefined ? undefined : await store.getEntry(conversation, result.answerEntryId);
	const answer = entry?.model?.find((m) => m.role === "assistant");
	if (!answer || answer.errorMessage || answer.stopReason === "error" || answer.stopReason === "aborted")
		return {
			status: answer?.stopReason === "aborted" ? "aborted" : "error",
			content: answer?.errorMessage || "No assistant response.",
		};
	return { status: "done", content: messageText(answer) };
}
