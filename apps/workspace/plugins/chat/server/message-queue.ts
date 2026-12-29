import type { SqliteExecutor } from "@tome/kit/sqlite";
import { type SettledSubmissionRecord, type SqliteConversationStore, submissionId } from "@tome/agent";
import { type ChannelSummary, TranscriptMessageSchema, trySchema } from "@tome/shared";
import { HttpError } from "@tome/kit/http";
import type { TomeDb } from "../../../src/storage/database.js";

// A queued input has no transcript entry yet. Project only its display fields,
// never the model context, expanded skill instructions or attachment bodies.
// After an answer, Stop can still interrupt a hook. Find the first input of
// the latest run by transcript order. A later steer may have overtaken an
// older follow-up, and the delivered inputs may already be settled.
export async function readMessageQueue(db: TomeDb, channel: ChannelSummary) {
	const rows = await db.sqlite.all<{
		channelId: string;
		submissionId: number;
		status: "queued" | "unanswered";
		delivery: "steer" | "followUp";
		content: string | null;
		guestName: string | null;
		skillSlug: string | null;
		templateRevision: string | null;
		context: string | null;
		files: string | null;
		owner: number | null;
		request: string | null;
	}>(
		`WITH latest AS (
			SELECT run_id FROM tome_submissions
			WHERE conversation_id = ? AND type = 'input' AND entry_id IS NOT NULL
			ORDER BY entry_id DESC LIMIT 1
		), previous AS (
			SELECT entry_id FROM tome_submissions
			WHERE conversation_id = ? AND type = 'input' AND entry_id IS NOT NULL
				AND run_id <> (SELECT run_id FROM latest)
			ORDER BY entry_id DESC LIMIT 1
		), waiting(channelId, submissionId) AS (
			SELECT c.id, s.id FROM tome_app_channels c JOIN tome_submissions s ON s.conversation_id = c.runtime_conversation_id
			WHERE c.id IN (SELECT ? UNION ALL SELECT child_channel_id FROM tome_app_subagents WHERE parent_channel_id = ?)
				AND s.status = 'queued'
			UNION ALL
			SELECT ?, id FROM tome_submissions
			WHERE conversation_id = ? AND status = 'unanswered' AND run_id IS NULL AND id > (
				SELECT id FROM tome_submissions
				WHERE conversation_id = ? AND type = 'input' AND entry_id > COALESCE((SELECT entry_id FROM previous), 0)
				ORDER BY entry_id LIMIT 1
			)
		)
		SELECT w.channelId, s.id AS submissionId, s.delivery, s.status,
		CASE WHEN json_extract(s.draft_json, '$.entry.kind') = 'workspace.user'
			THEN json_extract(s.draft_json, '$.entry.data.displayText')
			WHEN s.request_id LIKE '["helper",%' AND json_type(s.draft_json, '$.content') = 'text' THEN json_extract(s.draft_json, '$.content')
		END AS content,
		json_extract(s.draft_json, '$.entry.data.guest.name') AS guestName,
		json_extract(s.draft_json, '$.entry.data.skillSlug') AS skillSlug,
		json_extract(s.draft_json, '$.entry.data.templateRevision') AS templateRevision,
		json_extract(s.draft_json, '$.entry.data.mentions') AS context,
		json_extract(s.draft_json, '$.entry.data.attachments') AS files,
		json_extract(s.draft_json, '$.entry.data.owner') AS owner, s.request_id AS request
		FROM waiting w JOIN tome_submissions s ON s.id = w.submissionId
		WHERE s.type = 'input' AND s.entry_id IS NULL AND s.delivery IN ('steer', 'followUp')
			AND NOT EXISTS (SELECT 1 FROM tome_app_withdrawals WHERE channel_id = w.channelId AND submission_id = s.id)
		ORDER BY s.id`,
		channel.runtimeConversationId,
		channel.runtimeConversationId,
		channel.id,
		channel.id,
		channel.id,
		channel.runtimeConversationId,
		channel.runtimeConversationId,
	);
	return rows.map(({ content, guestName, skillSlug, templateRevision, context, files, owner, request, ...item }) => {
		const mentions = context
			? trySchema(TranscriptMessageSchema.properties.mentions, JSON.parse(context)).data
			: undefined;
		const attachments = files
			? trySchema(TranscriptMessageSchema.properties.attachments, JSON.parse(files)).data
			: undefined;
		return {
			...item,
			content: content ?? "",
			...(guestName && { guestName }),
			...(skillSlug && { skillSlug }),
			...(templateRevision && { templateRevision }),
			...(mentions && { mentions }),
			...(attachments && { attachments }),
			...(owner && { fromOwner: true }),
			...(owner && request?.startsWith("owner:") && { requestId: request.slice("owner:".length) }),
		};
	});
}

export type QueueSender = number | { requestId: string; authorize(sql: SqliteExecutor): Promise<unknown> };

// Only the workspace submits these manual inputs. Keep the receipt and settlement
// in one commit so a failed cancellation is still visible and can be retried.
export function withdrawInput(
	conversations: SqliteConversationStore,
	channelId: string,
	sender: QueueSender,
): Promise<SettledSubmissionRecord | undefined> {
	const missing = () => new HttpError(404, "Message not found.");
	return conversations.transaction(async ({ sql, store }) => {
		const owner = typeof sender === "number";
		if (!owner) await sender.authorize(sql);
		const row = await sql.get<{ id: number }>(
			`SELECT s.id FROM tome_app_channels c JOIN tome_submissions s ON s.conversation_id = c.runtime_conversation_id
			 WHERE c.id = ? AND ${owner ? "s.id" : "s.request_id"} = ?`,
			channelId,
			owner ? sender : sender.requestId,
		);
		if (!row) throw missing();
		const id = submissionId(row.id);
		const record = await store.getSubmission(id);
		const draft = record?.draft;
		if (draft?.type !== "input" || draft.notify || draft.entry?.kind !== "workspace.user") throw missing();
		if (owner) {
			const data = draft.entry.data;
			if (!data || typeof data !== "object" || !("owner" in data) || data.owner !== true) throw missing();
		}
		const receipt = () =>
			sql.get("SELECT 1 FROM tome_app_withdrawals WHERE channel_id = ? AND submission_id = ?", channelId, id);
		const outcome = await store.abortSubmission(id);
		if (outcome === "aborted") {
			await sql.run("INSERT INTO tome_app_withdrawals(channel_id, submission_id) VALUES(?, ?)", channelId, id);
			if (!(await receipt())) throw new Error("Missing withdrawal receipt.");
			const saved = await store.getSubmission(id);
			if (saved?.status !== "unanswered" || !saved.settlement) throw new Error("Missing withdrawn message.");
			return { ...saved, status: saved.status, settlement: saved.settlement };
		}
		if (outcome === "settled" && (await receipt())) return;
		throw new HttpError(
			409,
			"This message has already left the queue. Check the conversation before sending it again.",
		);
	});
}
