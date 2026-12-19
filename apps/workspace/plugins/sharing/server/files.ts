import type { SqliteDatabase } from "@tome/core/sqlite";
import { constants } from "node:fs";
import { open, realpath } from "node:fs/promises";
import type { ServerResponse } from "node:http";
import { sep } from "node:path";
import { pipeline } from "node:stream/promises";
import { HttpError } from "../../../src/http/http-body.js";

const missing = () => new HttpError(404, "File unavailable.");

export async function fileChoices(db: SqliteDatabase, channel: string) {
	const items = await db.all<{ id: string; filename: string; grants: string | null; blocked: string | null }>(
		`SELECT a.id,a.filename,group_concat(g.member) FILTER(WHERE g.access='read') AS grants,
  group_concat(g.member) FILTER(WHERE g.access='blocked') AS blocked
  FROM tome_app_attachments a LEFT JOIN tome_app_resource_grants g
  ON g.channel=a.channel_id AND g.extension='file' AND g.resource=a.id
  WHERE a.channel_id=? GROUP BY a.id ORDER BY a.created_at DESC`,
		channel,
	);
	return items.map(({ id, filename, grants, blocked }) => ({
		id,
		filename,
		members: grants?.split(",") ?? [],
		blocked: blocked?.split(",") ?? [],
	}));
}

export const sharedFiles = `FROM tome_app_shared_resources g
 JOIN tome_app_attachments a ON a.id=g.resource AND a.channel_id=g.channel_id
 WHERE g.extension='file' AND g.member=? AND g.session_hash=? AND g.expires>?`;

export function sendDownloadHeaders(res: ServerResponse, filename: string) {
	const name = encodeURIComponent(filename.replace(/["\\/\p{Cc}\p{Surrogate}]/gu, "_")).replaceAll("'", "%27");
	res.writeHead(200, {
		"content-type": "application/octet-stream",
		"content-disposition": `attachment; filename*=UTF-8''${name}`,
		"cache-control": "no-store",
		"x-content-type-options": "nosniff",
	});
}

export async function downloadSharedFile(
	db: SqliteDatabase,
	root: string,
	member: string,
	session: string,
	file: string,
	res: ServerResponse,
) {
	const row = await db.get<{ disk: string; filename: string }>(
		`SELECT a.disk_path AS disk, a.filename ${sharedFiles} AND a.id=?`,
		member,
		session,
		Date.now(),
		file,
	);
	if (!row) throw missing();
	const path = await realpath(row.disk).catch(() => undefined);
	if (!path?.startsWith((await realpath(root)) + sep)) throw missing();
	const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch(
		() => undefined,
	);
	if (!handle) throw missing();
	try {
		if (!(await handle.stat()).isFile()) throw missing();
		sendDownloadHeaders(res, row.filename);
		await pipeline(handle.createReadStream(), res);
	} finally {
		await handle.close();
	}
}
