import { isUtf8 } from "node:buffer";
import { createHash } from "node:crypto";
import { chatWidget, maxWidgetStateBytes, parseUiExtensionFile, widgetPageSize, type WidgetFile } from "@tome/shared";
import { sqliteObject } from "@tome/kit/objects";
import { HttpError } from "@tome/kit/http";
import { mergeJson } from "@tome/kit/delta";
import { jsonEqual, parseJson, stringifyJson } from "@tome/kit/json";
import {
	defineHistory,
	DocumentConflict,
	RevisionUnavailable,
	type SqliteDatabase,
	type SqliteExecutor,
} from "@tome/kit/sqlite";
import type { AppContext, HostSession } from "../../../src/extensions/app-registry.js";

const retain = 32;
const history = defineHistory("tome_app_widget_history", chatWidget.view.properties.json, { retain, compact: true });

export async function initializeWidgets(tx: SqliteExecutor) {
	await tx.exec(`CREATE TABLE IF NOT EXISTS tome_app_widgets (
  attachment TEXT PRIMARY KEY REFERENCES tome_app_attachments(id) ON DELETE CASCADE,
  channel TEXT NOT NULL REFERENCES tome_app_channels(id) ON DELETE CASCADE,
  widget TEXT NOT NULL, version INTEGER NOT NULL, digest TEXT NOT NULL,
  UNIQUE(channel,widget,version)) STRICT;
  ${history.schema}
  CREATE TRIGGER IF NOT EXISTS tome_drop_widget AFTER DELETE ON tome_app_widgets
  BEGIN DELETE FROM tome_app_widget_history WHERE id=OLD.attachment; END;`);
	await tx.run("INSERT INTO tome_app_migrations VALUES(27,'widget-history',?)", new Date().toISOString());
}

function digest(data: Buffer) {
	return createHash("sha256").update(data).digest("hex");
}

export function widgetArtifact(filename: string, data: Buffer) {
	if (!/\.html?$/i.test(filename) || data.length > 256 * 1024 || !isUtf8(data) || data.includes(0)) return;
	try {
		const extension = parseUiExtensionFile(data.toString("utf8"));
		return extension.views.includes("widget") ? { id: extension.id, digest: digest(data) } : undefined;
	} catch {
		// Plain HTML is still available as a static preview.
		return;
	}
}

export async function indexWidget(
	tx: SqliteExecutor,
	channel: string,
	attachment: string,
	widget: { id: string; digest: string },
) {
	await tx.run(
		`INSERT INTO tome_app_widgets SELECT ?,?,?,COALESCE(MAX(version),0)+1,?
 FROM tome_app_widgets WHERE channel=? AND widget=?`,
		attachment,
		channel,
		widget.id,
		widget.digest,
		channel,
		widget.id,
	);
}

export async function matchesWidget(tx: SqliteExecutor, id: string, data: Buffer) {
	const row = await tx.get<{ digest: string }>("SELECT digest FROM tome_app_widgets WHERE attachment=?", id);
	return row !== undefined && row.digest === digest(data);
}

type Target = { id: string; channel: string; widget: string; version: number };
function versions(sql: SqliteExecutor, scope: Target, before = Number.MAX_SAFE_INTEGER) {
	return sql.all<WidgetFile>(
		`SELECT a.id,a.filename,w.version,a.created_at AS at FROM tome_app_widgets w
 JOIN tome_app_attachments a ON a.id=w.attachment AND a.channel_id=w.channel
 WHERE w.channel=? AND w.widget=? AND w.version<? ORDER BY w.version DESC LIMIT ?`,
		scope.channel,
		scope.widget,
		before,
		widgetPageSize,
	);
}
async function previousState(sql: SqliteExecutor, target: Target) {
	const row = await sql.get<{ id: string; version: number; revision: number; body: string }>(
		`SELECT w.attachment AS id, w.version, h.revision, h.body FROM tome_app_widgets w
		JOIN tome_app_attachments a ON a.id=w.attachment AND a.channel_id=w.channel
		JOIN tome_app_widget_history h ON h.id=w.attachment
		WHERE w.channel=? AND w.widget=? AND w.version<? ORDER BY w.version DESC,h.revision DESC LIMIT 1`,
		target.channel,
		target.widget,
		target.version,
	);
	if (!row) return;
	const { body, ...source } = row;
	return { source, body };
}

function state(json: string) {
	if (Buffer.byteLength(json) > maxWidgetStateBytes) throw new HttpError(413, "Widget state is too large.");
	try {
		return parseJson(json);
	} catch {
		throw new HttpError(400, "Invalid widget data.");
	}
}

async function saveFrame(
	sql: SqliteExecutor,
	id: string,
	expected: number,
	json: string,
	previous?: string,
	retry = false,
) {
	const proposal = state(json);
	if (previous === undefined) return history.append(sql, id, expected, json);
	const base = state(previous);
	const current = await history.read(sql, id);
	const revision = current?.revision ?? 0;
	const distance = revision - expected;
	if (distance < 0 || distance >= retain) throw new DocumentConflict(id);
	const newer = distance ? await history.list(sql, id, { limit: distance }) : [];
	if (newer.some((row) => row.restored !== null)) throw new DocumentConflict(id);
	const stored = current?.value ?? "{}";
	if (!distance && stored === previous) return history.append(sql, id, revision, json);
	// The frame may have saved its own edits without seeing another frame's changes.
	const currentValue = state(stored);
	const combined = mergeJson(base, proposal, currentValue, { overlap: retry ? "coalesce" : "reject" });
	if (combined === undefined) throw new DocumentConflict(id);
	if (retry && jsonEqual(combined, currentValue)) return revision;
	for (const row of newer.slice(1)) {
		const prior = await history.read(sql, id, row.revision);
		if (!prior || mergeJson(base, proposal, state(prior.value)) === undefined) throw new DocumentConflict(id);
	}
	const next = stringifyJson(combined);
	if (Buffer.byteLength(next) > maxWidgetStateBytes) throw new DocumentConflict(id);
	return history.append(sql, id, revision, next);
}

async function save(write: Promise<number>) {
	try {
		return await write;
	} catch (error) {
		if (error instanceof DocumentConflict) throw new HttpError(409, "This widget changed. Reload its saved state.");
		if (error instanceof RevisionUnavailable) throw new HttpError(404, "This revision is no longer available.");
		throw error;
	}
}

export async function readWidgetState(sql: SqliteExecutor, id: string) {
	const current = await history.read(sql, id);
	return { revision: current?.revision ?? 0, json: current?.value ?? "{}" };
}

/** Keep idle sync and pointer moves independent of the document size. */
export async function widgetChanges(sql: SqliteExecutor, id: string, known?: number) {
	if (known !== undefined) {
		const [latest] = await history.list(sql, id, { limit: 1 });
		if ((latest?.revision ?? 0) === known) return { revision: known };
	}
	return readWidgetState(sql, id);
}

export function saveWidgetState(sql: SqliteExecutor, id: string, expected: number, json: string, previous: string) {
	return save(saveFrame(sql, id, expected, json, previous, true));
}

export function widgetObject(db: SqliteDatabase, objects: AppContext["objects"], events: AppContext["events"]) {
	return sqliteObject<typeof chatWidget, HostSession, Target>(chatWidget, db, {
		async authorize(sql, { key }) {
			// Only authenticated workspace clients reach this service. A guest file grant covers the download alone.
			const target = await sql.get<Target>(
				`SELECT a.id,w.channel,w.widget,w.version FROM tome_app_widgets w
 JOIN tome_app_attachments a ON a.id=w.attachment AND a.channel_id=w.channel WHERE w.attachment=?`,
				key,
			);
			if (!target) throw new HttpError(404, "Widget not found.");
			return target;
		},
		subscribe(key, refresh, { channel }) {
			const active = objects?.presence(chatWidget, key, () => true);
			const stop = active?.subscribe(refresh);
			const detach = events.observe((event) => {
				if (event.type === "channel.deleted" && event.channelId === channel) refresh();
				if (event.type === "channel.updated" && event.channel.id === channel) refresh();
			});
			return () => {
				stop?.();
				detach();
			};
		},
		async read(sql, target) {
			const current = await history.read(sql, target.id);
			return {
				version: target.version,
				viewers: objects?.presence(chatWidget, target.id, () => true).getSnapshot().length ?? 0,
				files: await versions(sql, target),
				copyFrom: current ? null : ((await previousState(sql, target))?.source ?? null),
				json: current?.value ?? "{}",
				revision: current?.revision ?? 0,
				history: await history.list(sql, target.id),
			};
		},
		methods: {
			save: (sql, { id }, { json, expected, previous }) => save(saveFrame(sql, id, expected, json, previous)),
			async copyState(sql, target, { id, version, revision }) {
				const prior = await previousState(sql, target);
				if (
					!prior ||
					prior.source.id !== id ||
					prior.source.version !== version ||
					prior.source.revision !== revision
				)
					throw new HttpError(409, "The source changed. Reload widget history.");
				return save(history.append(sql, target.id, 0, parseJson(prior.body, "string")));
			},
			restore: (sql, { id }, { expected, from }) => save(history.restore(sql, id, expected, from)),
			earlier: (sql, target, { before }) => versions(sql, target, before),
		},
	});
}
