import { HttpError, parseSchema, readJsonBody, sendJson } from "@tome/kit/http";
import type { SqliteExecutor } from "@tome/kit/sqlite";
import {
	AgentIdSchema,
	GuideChangeSchema,
	GuideProgressSchema,
	guideStages,
	readSchema,
	type GuideProgress,
} from "@tome/shared";
import type { HostRequest } from "../../../src/extensions/app-registry.js";
import type { TomeDb } from "../../../src/storage/database.js";
import { pairedDevice } from "../../devices/server/owner-schema.js";

export async function initializeGuideProgress(tx: SqliteExecutor) {
	await tx.exec(`CREATE TABLE IF NOT EXISTS tome_app_session_guides (
		owner TEXT REFERENCES tome_app_workspace_owners(id) ON DELETE CASCADE,
		profile TEXT NOT NULL REFERENCES tome_app_agents(id) ON DELETE CASCADE,
		chat TEXT NOT NULL REFERENCES tome_app_channels(id) ON DELETE CASCADE,
		stage TEXT NOT NULL
	);
	CREATE UNIQUE INDEX IF NOT EXISTS tome_session_guide_scope ON tome_app_session_guides (coalesce(owner,''),profile);`);
	await tx.run("INSERT INTO tome_app_migrations VALUES(41,'session-guides',?)", new Date().toISOString());
}

export async function sessionGuide(db: TomeDb, { method, url, req, res, device }: HostRequest) {
	if (method !== "GET" && method !== "PUT") throw new HttpError(405, "Read or update the guide.");
	const profile = parseSchema(AgentIdSchema, url.searchParams.get("profile"));
	const next = method === "PUT" ? parseSchema(GuideChangeSchema, await readJsonBody(req, 512)) : undefined;
	const progress = await db.sqlite.transaction(async (tx) => {
		const owner = device === undefined ? null : (await pairedDevice(tx, device)).owner_id;
		const current = await tx.get<GuideProgress>(
			"SELECT chat,stage FROM tome_app_session_guides WHERE owner IS ? AND profile=?",
			owner,
			profile,
		);
		if (!next) return current ?? null;
		if (next.stage === "done") {
			if (current?.chat !== next.chat) return current ?? null;
			await tx.run("DELETE FROM tome_app_session_guides WHERE owner IS ? AND profile=?", owner, profile);
			return null;
		}
		if (current?.chat === next.chat) {
			if (guideStages.indexOf(next.stage) <= guideStages.indexOf(current.stage)) return current;
		} else if (next.stage !== "review") return current ?? null;
		const target = await db.getChannel(next.chat, tx);
		if (!target || target.profileId !== profile || target.startedBy !== "user" || target.parentChannelId)
			throw new HttpError(404, "Choose a conversation in this profile.");
		if (
			current &&
			current.chat !== next.chat &&
			(await tx.get(
				"SELECT 1 FROM tome_app_channels WHERE id=? AND runtime_conversation_id>?",
				current.chat,
				target.runtimeConversationId,
			))
		)
			return current;
		await tx.run(
			`INSERT INTO tome_app_session_guides(owner,profile,chat,stage) VALUES(?,?,?,?)
			ON CONFLICT DO UPDATE SET chat=excluded.chat,stage=excluded.stage`,
			owner,
			profile,
			next.chat,
			next.stage,
		);
		return next;
	});
	sendJson(res, 200, readSchema(GuideProgressSchema, { progress }));
}
