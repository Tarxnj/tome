import { createHash } from "node:crypto";
import { describePrompt, readContext, conversationId, type PromptObservation } from "@tome/agent";
import type { SqliteDatabase, SqliteExecutor } from "@tome/kit/sqlite";
import { parseJson } from "@tome/kit/json";
import { HttpError } from "@tome/kit/http";
import { PromptCompositionSchema, readSchema, type RecordedInstructions } from "@tome/shared";
import type { AppContext } from "../../../src/extensions/app-registry.js";

const retained = 256;
const retainBytes = 16 * 1024 * 1024;
const pageSize = 50;

export async function initializePromptHistory(tx: SqliteExecutor) {
	await tx.exec(`CREATE TABLE IF NOT EXISTS tome_app_prompt_snapshots(
		channel TEXT NOT NULL REFERENCES tome_app_channels(id) ON DELETE CASCADE,
		digest TEXT NOT NULL,
		body TEXT NOT NULL,
		bytes INTEGER NOT NULL,
		PRIMARY KEY(channel,digest)
	) STRICT;
	CREATE TABLE IF NOT EXISTS tome_app_prompt_requests(
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		channel TEXT NOT NULL, digest TEXT NOT NULL,
		run TEXT NOT NULL, step TEXT NOT NULL, attempt INTEGER NOT NULL,
		at INTEGER NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL, thinking TEXT NOT NULL,
		UNIQUE(channel, run, step, attempt),
		FOREIGN KEY(channel,digest) REFERENCES tome_app_prompt_snapshots(channel,digest) ON DELETE CASCADE
	) STRICT;
	CREATE INDEX IF NOT EXISTS tome_app_prompt_timeline ON tome_app_prompt_requests(channel,id);
	CREATE INDEX IF NOT EXISTS tome_app_prompt_usage ON tome_app_prompt_requests(channel,digest);`);
	await tx.run("INSERT INTO tome_app_migrations VALUES(30,'prompt-history',?)", new Date().toISOString());
}

export async function savePrompt(db: SqliteDatabase, snapshot: PromptObservation) {
	const body = JSON.stringify(snapshot.composition);
	const digest = createHash("sha256").update(body).digest("hex");
	await db.transaction(async (tx) => {
		const row = await tx.get<{ id: string }>(
			"SELECT id FROM tome_app_channels WHERE runtime_conversation_id=?",
			Number(snapshot.conversationId),
		);
		if (!row) return;
		const channel = row.id;
		await tx.run(
			"INSERT OR IGNORE INTO tome_app_prompt_snapshots VALUES(?,?,?,?)",
			channel,
			digest,
			body,
			Buffer.byteLength(body),
		);
		await tx.run(
			`INSERT INTO tome_app_prompt_requests(channel,digest,run,step,attempt,at,provider,model,thinking)
			VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(channel,run,step,attempt) DO NOTHING`,
			channel,
			digest,
			snapshot.runId,
			snapshot.stepKey,
			snapshot.attempt,
			snapshot.at,
			snapshot.provider,
			snapshot.modelId,
			snapshot.thinkingLevel,
		);
		await tx.run(
			`DELETE FROM tome_app_prompt_requests WHERE channel=? AND id<=(
			SELECT id FROM tome_app_prompt_requests WHERE channel=? ORDER BY id DESC LIMIT 1 OFFSET ?)`,
			channel,
			channel,
			retained,
		);
		// Charge repeated prompt bodies once and keep the most recent complete snapshot even if it exceeds the budget.
		await tx.run(
			`WITH latest AS (
			SELECT digest,max(id) AS last FROM tome_app_prompt_requests WHERE channel=? GROUP BY digest
		), sizes AS (
			SELECT s.digest,l.last,sum(s.bytes) OVER (ORDER BY l.last DESC) AS bytes
			FROM tome_app_prompt_snapshots s LEFT JOIN latest l ON l.digest=s.digest WHERE s.channel=?
		)
		DELETE FROM tome_app_prompt_snapshots WHERE channel=? AND digest IN
			(SELECT digest FROM sizes WHERE last IS NULL OR (bytes>? AND last<(SELECT max(last) FROM latest)))`,
			channel,
			channel,
			channel,
			retainBytes,
		);
	});
}

type Request = RecordedInstructions["requests"][number];
type Selection = { request?: number | undefined; before?: number | undefined };

async function promptPage(tx: SqliteExecutor, id: string, options: Selection) {
	const fields = "id, at, provider, model AS modelId, thinking AS thinkingLevel, attempt";
	const rows = await tx.all<Request>(
		`SELECT ${fields} FROM tome_app_prompt_requests WHERE channel=? AND id<? ORDER BY id DESC LIMIT ?`,
		id,
		options.before ?? Number.MAX_SAFE_INTEGER,
		pageSize + 1,
	);
	const requests = rows.slice(0, pageSize);
	const next = rows.length > pageSize ? (requests.at(-1)?.id ?? null) : null;
	const requestId = options.request ?? requests[0]?.id;
	const entry =
		requestId === undefined
			? undefined
			: await tx.get<Request & { body: string }>(
					`SELECT ${fields},body FROM tome_app_prompt_requests JOIN tome_app_prompt_snapshots USING(channel,digest)
		WHERE channel=? AND id=?`,
					id,
					requestId,
				);
	if (!entry) {
		if (requestId !== undefined || options.before !== undefined)
			throw new HttpError(404, "Saved prompt request not found.");
		return { requests, next, request: null };
	}
	const { body, ...request } = entry;
	return { requests, next, request, composition: readSchema(PromptCompositionSchema, parseJson(body)) };
}

export async function recordedInstructions(
	{ db, runtime }: Pick<AppContext, "db" | "runtime">,
	id: string,
	options: Selection = {},
): Promise<RecordedInstructions> {
	const channel = await db.getChannel(id);
	if (!channel) throw new HttpError(404, "Conversation not found.");
	const read = (tx: SqliteExecutor) => promptPage(tx, id, options);
	const { composition: stored, ...history } = await (db.sqlite.readTransaction?.(read) ?? db.sqlite.transaction(read));
	const composition =
		stored ??
		describePrompt((await readContext(runtime.store, conversationId(channel.runtimeConversationId))).messages);
	return {
		...composition,
		toolMenu: composition.sections.find((section) => section.key === "tome-tools")?.text ?? "",
		...history,
	};
}
