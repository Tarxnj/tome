import { createHash } from "node:crypto";
import { isAbsolute, relative, sep } from "node:path";
import { readStableFile } from "@tome/kit/files";
import { createPresence } from "@tome/kit/objects";
import { parseJson } from "@tome/kit/json";
import { HttpError, parseSchema, readJsonBody, sendJson, type ApiRequest } from "@tome/kit/http";
import type { SqliteDatabase, SqliteExecutor } from "@tome/kit/sqlite";
import {
	chatWidget,
	maxWidgetPacketBytes,
	maxWidgetPresenceBytes,
	WidgetPeerSchema,
	WidgetSyncSchema,
	type WidgetPeer,
	type WidgetSession,
} from "@tome/shared";
import type { AppContext, SharedResources } from "../../../src/extensions/app-registry.js";
import { readWidgetState, saveWidgetState, widgetChanges } from "./widgets.js";

type Viewer = { device?: string } | { member: string; sessionHash: string };
type Target = { id: string; channel: string; digest: string; filename: string; disk: string };
type Reader = {
	member: string;
	principal: string;
	session_hash: string | null;
	expires: number;
	name: string;
	access: WidgetPeer["access"];
};
const missing = () => new HttpError(404, "Widget unavailable.");
const changed = () => new HttpError(409, "Widget access changed. Reopen it before making more changes.");
const sessions = new WeakMap<SqliteDatabase, ReturnType<typeof createPresence<typeof WidgetPeerSchema>>>();
const hash = (...parts: unknown[]) => createHash("sha256").update(JSON.stringify(parts)).digest("hex");

async function target(tx: SqliteExecutor, id: string) {
	const row = await tx.get<Target>(
		`SELECT a.id,w.channel,w.digest,a.filename,a.disk_path AS disk FROM tome_app_widgets w
		JOIN tome_app_attachments a ON a.id=w.attachment AND a.channel_id=w.channel WHERE w.attachment=?`,
		id,
	);
	if (!row) throw missing();
	return row;
}

export async function authorizeWidget(tx: SqliteExecutor, id: string, viewer: Viewer) {
	const widget = await target(tx, id);
	if (
		"member" in viewer &&
		!(await tx.get(
			"SELECT 1 FROM tome_app_guest_access WHERE id=? AND session_hash=? AND expires>?",
			viewer.member,
			viewer.sessionHash,
			Date.now(),
		))
	)
		throw new HttpError(401, "Access ended.");
	const readers = await tx.all<Reader>(
		`SELECT g.member,g.principal,g.session_hash,g.expires,g.access,m.name FROM tome_app_shared_resources g
		JOIN tome_app_guest_access m ON m.id=g.member
		WHERE g.channel_id=? AND g.extension='attachments' AND g.resource=? AND g.expires>?
		ORDER BY g.member`,
		widget.channel,
		id,
		Date.now(),
	);
	const grant =
		"member" in viewer
			? readers.find((reader) => reader.member === viewer.member && reader.session_hash === viewer.sessionHash)
			: { name: "Owner", access: "edit" as const };
	if (!grant) throw missing();
	return {
		widget,
		grant,
		audience: hash(
			widget.digest,
			readers.map(({ member, principal, name, access }) => [member, principal, name, access]),
		),
	};
}

/** Widgets are explicit resources. File downloads do not grant this data. */
export const widgetResources: SharedResources = {
	async list(tx, channel) {
		const files = await tx.all<{ id: string; filename: string }>(
			`SELECT a.id,a.filename FROM tome_app_widgets w JOIN tome_app_attachments a
			ON a.id=w.attachment AND a.channel_id=w.channel WHERE w.channel=? ORDER BY w.rowid DESC`,
			channel,
		);
		return files.map(({ id, filename }) => ({ id, title: `Widget · ${filename}`, kind: "json", schema: {} }));
	},
	async read(tx, channel, id) {
		if ((await target(tx, id)).channel !== channel) throw missing();
		return (await readWidgetState(tx, id)).json;
	},
	async write(tx, channel, id, json) {
		if ((await target(tx, id)).channel !== channel) throw missing();
		const previous = await readWidgetState(tx, id);
		await saveWidgetState(tx, id, previous.revision, json, previous.json);
	},
};

export async function checkedWidgetSource(db: SqliteDatabase, viewer: Viewer, id: string, directory: string) {
	const { widget, audience } = await authorizeWidget(db, id, viewer);
	const suffix = relative(directory, widget.disk);
	if (isAbsolute(suffix) || suffix === ".." || suffix.startsWith(`..${sep}`)) throw missing();
	const data = await readStableFile(widget.disk, 1).catch(() => {
		throw missing();
	});
	if (data.length > 256 * 1024 || createHash("sha256").update(data).digest("hex") !== widget.digest) throw missing();
	if ((await authorizeWidget(db, id, viewer)).audience !== audience) throw changed();
	return { widget, audience, data };
}

export async function syncWidget(
	request: ApiRequest,
	db: SqliteDatabase,
	viewer: Viewer,
	id: string,
	directory: string,
	objects?: Pick<NonNullable<AppContext["objects"]>, "invalidate">,
) {
	const { req, res, method } = request;
	if (method === "GET") {
		const { widget, data } = await checkedWidgetSource(db, viewer, id, directory);
		sendJson(res, 200, { filename: widget.filename, html: data.toString("utf8") });
		return;
	}
	if (method !== "POST") throw new HttpError(405, "Method not allowed.");
	const input = parseSchema(WidgetSyncSchema, await readJsonBody(req, maxWidgetPacketBytes));
	let presence = sessions.get(db);
	if (!presence) {
		presence = createPresence(WidgetPeerSchema);
		sessions.set(db, presence);
	}
	const registry = presence;
	const established = "token" in input ? input : undefined;
	const sync = async (tx: SqliteExecutor) => {
		const { grant, audience } = await authorizeWidget(tx, id, viewer);
		const identity = "member" in viewer ? viewer.sessionHash : (viewer.device ?? "host");
		const selfID = hash(id, identity, input.tab);
		const token = hash(selfID, audience);
		if (established && established.token !== token) throw changed();
		if (established?.save) {
			if (grant.access !== "edit") throw new HttpError(403, "This widget is read only.");
			const { expected, json, previous } = established.save;
			await saveWidgetState(tx, id, expected, json, previous);
		}
		const saved = await widgetChanges(tx, id, established?.save ? undefined : established?.revision);
		const room = hash(id, audience);
		const value = established?.presence;
		if (value?.json) {
			if (Buffer.byteLength(value.json) > maxWidgetPresenceBytes)
				throw new HttpError(413, "Widget presence is too large.");
			try {
				parseJson(value.json);
			} catch {
				throw new HttpError(400, "Invalid widget presence.");
			}
		}
		const current = registry.snapshot(room).find((entry) => entry.key === selfID)?.value.presence;
		const self: WidgetPeer = {
			id: selfID,
			name: grant.name,
			access: grant.access,
			presence: value === null ? {} : (value ?? current ?? {}),
		};
		if (established?.leave) registry.remove(room, selfID);
		else {
			try {
				registry.publish(room, selfID, self);
			} catch (error) {
				if (error instanceof RangeError) throw new HttpError(429, "This widget has too many active viewers.");
				throw error;
			}
		}
		return {
			self,
			token,
			...saved,
			people: registry.snapshot(room).flatMap(({ key, value }) => (key === selfID ? [] : [value])),
		} satisfies WidgetSession;
	};
	const result =
		!established?.save && db.readTransaction ? await db.readTransaction(sync) : await db.transaction(sync);
	if (established?.save) objects?.invalidate(chatWidget, id);
	sendJson(res, 200, result);
}
