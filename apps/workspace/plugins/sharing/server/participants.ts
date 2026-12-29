import type { SqliteDatabase, SqliteExecutor } from "@tome/kit/sqlite";
import { PresenceSchema, type DiscussionReader } from "@tome/shared";
import { HttpError, parseSchema } from "@tome/kit/http";

export async function initializeParticipants(tx: SqliteExecutor) {
	await tx.exec(`
 DROP VIEW IF EXISTS tome_app_shared_resources;
 DROP VIEW IF EXISTS tome_app_shared_files;
 DROP VIEW IF EXISTS tome_app_shared_notes;
 ALTER TABLE tome_app_resource_grants RENAME TO prior_resource_grants;
 CREATE TABLE tome_app_resource_grants (
 member TEXT NOT NULL REFERENCES tome_app_members(id) ON DELETE CASCADE,
 channel TEXT NOT NULL REFERENCES tome_app_channels(id) ON DELETE CASCADE,
 extension TEXT NOT NULL, resource TEXT NOT NULL, access TEXT NOT NULL CHECK(access IN ('read','edit')),
 PRIMARY KEY(channel,member,extension,resource));
 INSERT INTO tome_app_resource_grants
 SELECT g.member,m.channel_id,g.extension,g.resource,g.access FROM prior_resource_grants g JOIN tome_app_members m ON m.id=g.member;
 DROP TABLE prior_resource_grants;
 CREATE TABLE tome_app_discussion_readers(
 channel TEXT NOT NULL REFERENCES tome_app_channels(id) ON DELETE CASCADE,
 member TEXT REFERENCES tome_app_members(id) ON DELETE CASCADE,
 through INTEGER NOT NULL, seen INTEGER NOT NULL);
 CREATE UNIQUE INDEX tome_reader ON tome_app_discussion_readers(channel,coalesce(member,''));
 `);
	await tx.run("INSERT INTO tome_app_migrations VALUES(9,'discussion-participants',?)", new Date().toISOString());
}

type DiscussionViewer = { channel: string } | { member: string; session: string };

export async function discussionPresence(db: SqliteDatabase, viewer: DiscussionViewer, body: unknown) {
	const { through } = parseSchema(PresenceSchema, body);
	return db.transaction(async (tx) => {
		const now = Date.now();
		const who =
			"channel" in viewer
				? { channel: viewer.channel, principal: null }
				: await tx.get<{ channel: string; principal: string }>(
						"SELECT channel_id AS channel,principal FROM tome_app_guest_access WHERE resource_extension IS NULL AND id=? AND session_hash=? AND expires>?",
						viewer.member,
						viewer.session,
						now,
					);
		if (!who) throw new HttpError(401, "Access ended.");
		const { channel, principal } = who;
		if (through && !(await tx.get("SELECT 1 FROM tome_app_posts WHERE channel_id=? AND id=?", channel, through)))
			throw new HttpError(400, "Unknown discussion post.");
		await tx.run(
			`INSERT INTO tome_app_discussion_readers VALUES(?,?,?,?)
 ON CONFLICT DO UPDATE SET through=max(through,excluded.through),seen=excluded.seen
 WHERE through<excluded.through OR seen<=excluded.seen-5000`,
			channel,
			principal,
			through,
			now,
		);
		return discussionReaders(tx, channel, principal, now);
	});
}

export async function discussionReaders(
	tx: SqliteExecutor,
	channel: string,
	principal: string | null = null,
	now = Date.now(),
) {
	const others = await tx.all<Omit<DiscussionReader, "online"> & { online: number }>(
		`
 SELECT coalesce(g.name,'Owner') AS name,r.through,r.seen>? AS online
 FROM tome_app_discussion_readers r LEFT JOIN tome_app_guest_access g
 ON g.channel_id=r.channel AND g.principal=r.member AND g.expires>?
 WHERE r.channel=? AND r.member IS NOT ? AND (r.member IS NULL OR g.principal IS NOT NULL)
 AND (r.through>0 OR r.seen>?) ORDER BY name`,
		now - 30000,
		now,
		channel,
		principal,
		now - 30000,
	);
	return others.map((r) => ({ ...r, online: Boolean(r.online) }));
}
