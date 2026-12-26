import type { SqliteDatabase } from "@tome/spine/sqlite";
import { parseJson } from "@tome/spine/json";
import { DiscordLinkSchema, readSchema, type DiscordExchange, type DiscordLink } from "@tome/shared";
import type { SecretBox } from "../../../src/security.js";

export type StoredBot = { id: string; name: string; token: string; paused: number };
export async function prepareDiscord(db: SqliteDatabase) {
	await db.exec(
		"CREATE TABLE IF NOT EXISTS tome_app_discord_bots(id TEXT PRIMARY KEY,name TEXT NOT NULL,token TEXT NOT NULL,paused INTEGER NOT NULL);" +
			"CREATE TABLE IF NOT EXISTS tome_app_discord_links(channel TEXT PRIMARY KEY,bot TEXT NOT NULL REFERENCES tome_app_discord_bots(id) ON DELETE CASCADE,settings TEXT NOT NULL);" +
			"CREATE TABLE IF NOT EXISTS tome_app_discord_exchanges(id TEXT PRIMARY KEY,channel TEXT NOT NULL REFERENCES tome_app_discord_links(channel) ON DELETE CASCADE,room TEXT NOT NULL,user TEXT NOT NULL,model TEXT NOT NULL,at INTEGER NOT NULL,state TEXT NOT NULL,question TEXT NOT NULL,answer TEXT);" +
			"CREATE INDEX IF NOT EXISTS tome_discord_history ON tome_app_discord_exchanges(channel,at);",
	);
	// A restart cannot prove whether the other end accepted a request. Never re-send it automatically.
	await db.run(
		"UPDATE tome_app_discord_exchanges SET state=CASE state WHEN 'thinking' THEN 'interrupted' ELSE 'unconfirmed' END WHERE state IN ('thinking','sending')",
	);
}

export async function savedLinks(db: SqliteDatabase, bot: string) {
	const rows = await db.all<{ settings: string }>(
		"SELECT settings FROM tome_app_discord_links WHERE bot=? ORDER BY rowid",
		bot,
	);
	return rows.map((row) => readSchema(DiscordLinkSchema, parseJson(row.settings)));
}

type Target = Pick<DiscordLink, "channel" | "provider" | "model">;
const modelKey = ({ provider, model }: Target) => JSON.stringify([provider, model]);

export function exchangeHistory(db: SqliteDatabase, secrets: SecretBox) {
	function decode(row: DiscordExchange) {
		return {
			...row,
			question: secrets.decrypt(row.question),
			answer: row.answer === null ? null : secrets.decrypt(row.answer),
		};
	}
	return {
		async claim(target: Target, message: Pick<DiscordExchange, "id" | "room" | "user" | "question">) {
			const { channel } = target;
			const { id, room, user, question } = message;
			return db.transaction(async (tx) => {
				const now = Date.now();
				if (!(await tx.get("SELECT 1 FROM tome_app_discord_links WHERE channel=?", channel))) return false;
				const recent = await tx.get(
					"SELECT 1 FROM tome_app_discord_exchanges WHERE channel=? AND at>? LIMIT 1 OFFSET 5",
					channel,
					now - 60_000,
				);
				const added = await tx.runCounted(
					"INSERT OR IGNORE INTO tome_app_discord_exchanges(id,channel,room,user,model,at,state,question) VALUES(?,?,?,?,?,?,?,?)",
					id,
					channel,
					room,
					user,
					modelKey(target),
					now,
					recent ? "limited" : "thinking",
					secrets.encrypt(question),
				);
				if (!added) return false;
				// Keep the newest 100 Discord IDs. A replay older than that window cannot displace a newer message.
				const removed = await tx.runCounted(
					"DELETE FROM tome_app_discord_exchanges WHERE id IN (SELECT id FROM tome_app_discord_exchanges WHERE channel=? ORDER BY length(id) DESC, id DESC LIMIT -1 OFFSET 100)",
					channel,
				);
				return (
					!recent && (!removed || Boolean(await tx.get("SELECT 1 FROM tome_app_discord_exchanges WHERE id=?", id)))
				);
			});
		},
		async recent(channel: string) {
			const rows = await db.all<DiscordExchange>(
				"SELECT id,room,user,at,state,question,answer FROM tome_app_discord_exchanges WHERE channel=? ORDER BY rowid DESC LIMIT 100",
				channel,
			);
			return rows.map(decode);
		},
		async context(target: Target, room: string, user: string) {
			const rows = await db.all<DiscordExchange>(
				"SELECT * FROM tome_app_discord_exchanges WHERE channel=? AND model=? AND room=? AND user=? AND state='sent' ORDER BY rowid DESC LIMIT 6",
				target.channel,
				modelKey(target),
				room,
				user,
			);
			return rows
				.reverse()
				.map(decode)
				.map(({ question, answer }) => ({ question, answer }));
		},
		async update(id: string, state: DiscordExchange["state"], text?: string) {
			await db.run(
				"UPDATE tome_app_discord_exchanges SET state=?,answer=coalesce(?,answer) WHERE id=?",
				state,
				text === undefined ? null : secrets.encrypt(text),
				id,
			);
		},
	};
}
