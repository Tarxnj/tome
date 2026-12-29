import { canAdministerWorkspace } from "../../../src/extensions/app-registry.js";
import { randomUUID } from "node:crypto";
import { Type } from "typebox";
import { definePlugin } from "../../../src/extensions/v1.js";
import { HttpError, parseSchema, readJsonBody, sendJson } from "@tome/kit/http";
import type { SqliteExecutor } from "@tome/kit/sqlite";
import { destinations } from "./delivery.js";
import { startInboxWorker } from "./inbox-worker.js";

const event = Type.Object(
	{
		id: Type.String({ pattern: "^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,127}$" }),
		content: Type.String({ trim: true, minLength: 1, maxLength: 32000 }),
		at: Type.Optional(Type.Integer({ minimum: 0, maximum: 8640000000000000 })),
		everyMinutes: Type.Optional(Type.Integer({ minimum: 1, maximum: 525600 })),
		deliver: Type.Optional(Type.Boolean()),
	},
	{ additionalProperties: false },
);

const fields = "id,content,status,dueAt,everyMinutes,attempts,checkAt, target IS NOT NULL AS delivery";
const pageSize = 100;
const pending = "(checkAt IS NOT NULL OR attempts<>0)";

async function listJobs(sqlite: SqliteExecutor, channel: string, cursor: string | null) {
	const after = cursor ? /^([01]):([1-9]\d{0,15})$/.exec(cursor) : null;
	if (cursor && (!after || !Number.isSafeInteger(Number(after[2])))) throw new HttpError(400, "Invalid inbox cursor.");
	const rows = await sqlite.all<{ position: string } & Record<string, unknown>>(
		`SELECT ${fields},${pending} || ':' || rowid AS position FROM tome_app_inbox
		WHERE channel=? ${after ? `AND (${pending},rowid) < (?,?)` : ""}
		ORDER BY ${pending} DESC,rowid DESC LIMIT ?`,
		channel,
		...(after ? [Number(after[1]), Number(after[2])] : []),
		pageSize + 1,
	);
	const jobs = rows.slice(0, pageSize).map(({ position: _, ...job }) => job);
	if (cursor === null) return jobs;
	const next = rows.length > pageSize ? rows[pageSize - 1]?.position : null;
	return { jobs, next };
}

export const inboxApp = definePlugin({
	name: "inbox",
	version: "1",
	async start(context) {
		const { db, options } = context;
		if (options.disabledApps?.includes("chat")) return {};
		const { sqlite } = db;
		const targets = destinations();
		await sqlite.exec(`CREATE TABLE IF NOT EXISTS tome_app_inbox(
			channel TEXT NOT NULL REFERENCES tome_app_channels(id) ON DELETE CASCADE,
			id TEXT NOT NULL, content TEXT NOT NULL, requestedAt INTEGER, everyMinutes INTEGER, target TEXT,
			key TEXT NOT NULL UNIQUE, status TEXT NOT NULL DEFAULT 'queued', dueAt INTEGER NOT NULL,
			checkAt INTEGER, submission INTEGER, result TEXT, attempts INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(channel,id));
			CREATE INDEX IF NOT EXISTS tome_app_inbox_due ON tome_app_inbox(checkAt) WHERE checkAt IS NOT NULL;`);
		const worker = startInboxWorker(context, targets);
		return {
			close: worker.close,
			async handle(request) {
				const { req, res, url, method } = request;
				const match = /^\/api\/channels\/([a-z0-9-]+)\/inbox(?:\/([a-zA-Z0-9_.-]+)(?:\/(cancel|retry))?)?$/.exec(
					url.pathname,
				);
				if (!match) return false;
				if (!canAdministerWorkspace(request)) throw new HttpError(403, "Manage the inbox on the host.");
				const [, channel, id, action] = match;
				const chat = channel ? await db.getChannel(channel) : undefined;
				if (!channel || chat?.startedBy !== "user") throw new HttpError(404, "Conversation unavailable.");
				if (chat.movedTo && method === "POST" && action !== "cancel")
					throw new HttpError(409, "This conversation has moved.");
				const read = (key: string) =>
					sqlite.get(`SELECT ${fields},result FROM tome_app_inbox WHERE channel=? AND id=?`, channel, key);
				if (method === "GET" && !action) {
					const item = id ? await read(id) : await listJobs(sqlite, channel, url.searchParams.get("cursor"));
					if (!item) throw new HttpError(404, "Unknown event.");
					sendJson(res, 200, item);
				} else if (method === "POST" && id && action) {
					const change =
						action === "cancel"
							? "SET checkAt=NULL,attempts=0,status='cancelled' WHERE channel=? AND id=? AND status='queued'"
							: "SET attempts=0,checkAt=0 WHERE channel=? AND id=? AND attempts>0 AND status IN ('queued','admitting','running','delivering')";
					if (!(await sqlite.runCounted(`UPDATE tome_app_inbox ${change}`, channel, id)))
						throw new HttpError(409, "Event cannot be changed in its current state.");
					sendJson(res, 200, await read(id));
					worker.wake();
				} else if (method === "POST" && !id) {
					const input = parseSchema(event, await readJsonBody(req, 131072));
					const target = input.deliver ? targets.get(channel)?.fingerprint : null;
					if (target === undefined)
						throw new HttpError(409, "Configure a delivery destination for this conversation first.");
					const due = input.at ?? Date.now();
					const accepted = await sqlite.transaction(async (tx) => {
						await tx.run(
							`INSERT INTO tome_app_inbox(channel,id,content,requestedAt,everyMinutes,target,key,dueAt,checkAt)
							VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(channel,id) DO NOTHING`,
							channel,
							input.id,
							input.content,
							input.at ?? null,
							input.everyMinutes ?? null,
							target,
							randomUUID(),
							due,
							due,
						);
						return tx.get(
							"SELECT " +
								fields +
								" FROM tome_app_inbox WHERE channel=? AND id=? AND content=? AND requestedAt IS ? AND everyMinutes IS ? AND target IS ?",
							channel,
							input.id,
							input.content,
							input.at ?? null,
							input.everyMinutes ?? null,
							target,
						);
					});
					if (!accepted) throw new HttpError(409, "This ID already belongs to a different event.");
					sendJson(res, 202, accepted);
					worker.wake();
				} else return false;
				return true;
			},
		};
	},
});
