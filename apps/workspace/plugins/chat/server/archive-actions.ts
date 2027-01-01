import { HttpError } from "@tome/kit/http";
import type { SqliteExecutor } from "@tome/kit/sqlite";
import type { ChannelSummary } from "@tome/shared";
import { Type, type Static } from "typebox";
import { privateAppChat } from "../../connections/server/app-grants.js";
import { guestChannels } from "../../sharing/server/inherited-access.js";
import { type ArchiveHost, requireIdleChat, setChatArchive } from "./archive.js";

export const ArchiveAction = Type.Object(
	{
		action: Type.Enum(["list", "archive", "restore", "remove"]),
		title: Type.Optional(Type.String({ minLength: 1, maxLength: 320 })),
		id: Type.Optional(Type.String({ minLength: 1, maxLength: 128 })),
		ifUpdatedAt: Type.Optional(Type.String({ minLength: 1, maxLength: 64 })),
		before: Type.Optional(Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER })),
	},
	{ additionalProperties: false },
);

export async function manageArchive(
	host: ArchiveHost,
	chat: ChannelSummary,
	request: Static<typeof ArchiveAction>,
	check: () => void,
) {
	const { db, runtime } = host;
	const { action, id, ifUpdatedAt, before } = request;
	const verify = async (tx: SqliteExecutor) => {
		const owner = await privateAppChat(db, chat.id, tx);
		if (!owner || owner.profileId !== chat.profileId || owner.agentId !== chat.agentId)
			throw new HttpError(403, "This chat cannot manage the archive.");
		check();
	};
	if (action === "list") {
		if (id !== undefined || ifUpdatedAt !== undefined || request.title !== undefined)
			throw new HttpError(400, "List chats before choosing one.");
		return db.sqlite.transaction(async (tx) => {
			await verify(tx);
			const rows = await tx.all<{ id: string; title: string; archived: number; updatedAt: string; cursor: number }>(
				`SELECT id,substr(coalesce(nullif(summary,''),nullif(opening,''),name),1,160) AS title,archived,updated_at AS updatedAt,
					runtime_conversation_id AS cursor FROM tome_app_channels c WHERE c.agent_id=? AND c.profile_id=?
					AND c.id<>? AND c.parent_channel_id IS NULL AND c.started_by='user' AND c.runtime_conversation_id<?
					AND NOT EXISTS(SELECT 1 FROM tome_app_moves WHERE channel=c.id)
					AND NOT EXISTS(SELECT 1 FROM ${guestChannels} g WHERE g.channel_id=c.id AND g.expires>?)
					ORDER BY c.runtime_conversation_id DESC LIMIT 41`,
				chat.agentId,
				chat.profileId,
				chat.id,
				before ?? Number.MAX_SAFE_INTEGER,
				Date.now(),
			);
			check();
			return {
				chats: rows
					.slice(0, 40)
					.map(({ id, title, archived, updatedAt }) => ({ id, title, archived: !!archived, updatedAt })),
				...(rows.length > 40 && { nextBefore: rows[39]?.cursor }),
			};
		});
	}
	if (!id || !ifUpdatedAt || before !== undefined)
		throw new HttpError(400, "Use the chat id and ifUpdatedAt from the latest list.");
	const authorize = async (tx: SqliteExecutor) => {
		await verify(tx);
		const target = await privateAppChat(db, id, tx);
		if (!target || id === chat.id || target.profileId !== chat.profileId || target.agentId !== chat.agentId)
			throw new HttpError(403, "Choose another private chat in this profile and project.");
		if (action === "remove") {
			const title = [...(target.summary || target.opening || target.name)].slice(0, 160).join("");
			if (!target.archived || target.updatedAt !== ifUpdatedAt || request.title !== title)
				throw new HttpError(409, "Check the archive again before deleting this chat.");
			await requireIdleChat(tx, runtime, id);
		}
		check();
	};
	if (action === "remove") {
		await runtime.deleteChannel(id, authorize);
		return { id, removed: true };
	}
	const fresh = await setChatArchive(host, id, { archived: action === "archive", ifUpdatedAt }, authorize);
	return { id, archived: !!fresh.archived, updatedAt: fresh.updatedAt };
}
