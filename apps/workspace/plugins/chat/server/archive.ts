import { HttpError } from "@tome/kit/http";
import type { SqliteExecutor } from "@tome/kit/sqlite";
import type { ArchiveChat } from "@tome/shared";
import type { AppContext } from "../../../src/extensions/app-registry.js";

export type ArchiveHost = Pick<AppContext, "db" | "runtime" | "events">;

export async function setChatArchive(
	{ db, runtime, events }: ArchiveHost,
	id: string,
	change: ArchiveChat,
	authorize?: (tx: SqliteExecutor) => Promise<void>,
) {
	await db.sqlite.transaction(async (tx) => {
		await authorize?.(tx);
		const current = await db.getChannel(id, tx);
		if (!current) throw new HttpError(404, "Conversation not found.");
		if (current.updatedAt !== change.ifUpdatedAt)
			throw new HttpError(409, "The chat changed. Refresh it before changing the archive.");
		if (Boolean(current.archived) === change.archived) return;
		if (change.archived) await requireIdleChat(tx, runtime, id);
		const now = new Date(Math.max(Date.now(), Date.parse(current.updatedAt) + 1)).toISOString();
		await tx.run(
			"UPDATE tome_app_channels SET archived=?, updated_at=? WHERE id=?",
			Number(change.archived),
			now,
			id,
		);
	});
	const fresh = await runtime.getChannelSummary(id);
	if (!fresh) throw new HttpError(404, "Conversation not found.");
	events.emit({ type: "channel.updated", channel: fresh });
	return fresh;
}

export async function requireIdleChat(tx: SqliteExecutor, runtime: ArchiveHost["runtime"], id: string) {
	const busy = await tx.get(
		`WITH RECURSIVE chats(id,conversation) AS (
			SELECT id,runtime_conversation_id FROM tome_app_channels WHERE id=?
			UNION SELECT c.id,c.runtime_conversation_id FROM tome_app_channels c JOIN chats p ON c.parent_channel_id=p.id
		)
		SELECT 1 FROM chats c JOIN tome_conversations r ON r.id=c.conversation WHERE r.active_run_json IS NOT NULL
		UNION ALL SELECT 1 FROM chats c JOIN tome_app_approvals a ON a.channel_id=c.id WHERE a.status='pending'
		LIMIT 1`,
		id,
	);
	if (busy || runtime.isSubmitting(id))
		throw new HttpError(409, "Wait for this chat and its helpers to finish first.");
}
