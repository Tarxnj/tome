import type { ConversationId, SignalBufferOutcome, StreamProgressPayload, StreamProgressRecord } from "@tome/agent";
import { type PgProgressRow, decodeProgress } from "./conversation-records.ts";
import { parseJson, copyJson, type JsonValue } from "@tome/spine/json";
import {
	snapshotProgress,
	captureSignalTargets,
	validateProgressAddress,
	validateSignalAddress,
} from "@tome/agent/store/records";
import { toNumber, type PostgresExecutor, type PostgresValue } from "./database.ts";
import type { StoreHost } from "./store-host.ts";

async function write(host: StoreHost, sql: string, params: readonly PostgresValue[]) {
	const changed = await host.writeTransaction(async (tx) => {
		const result = await tx.query(sql, params);
		if (!result.rows.length) return false;
		await host.bumpRevisionTx(tx);
		return true;
	});
	if (changed) host.emitCommit();
	return changed;
}

export async function saveSignal(
	host: StoreHost,
	runId: string,
	signal: string,
	key: string,
	payload: JsonValue,
): Promise<"delivered" | "duplicate"> {
	validateSignalAddress(runId, signal, key);
	const encoded = JSON.stringify(copyJson(payload));
	const inserted = await host.writeTransaction(async (tx) => {
		const result = await tx.query(
			`INSERT INTO ${host.prefix}signals (run_id, signal, key, payload_json, consumed)
		 VALUES ($1, $2, $3, $4, 0)
		 ON CONFLICT (run_id, signal, key) DO NOTHING RETURNING run_id`,
			[runId, signal, key, encoded],
		);
		if (!result.rows.length) {
			const prior = await tx.query(
				`SELECT 1 FROM ${host.prefix}signals WHERE run_id = $1 AND signal = $2 AND key = $3`,
				[runId, signal, key],
			);
			if (!prior.rows.length) throw new Error("Could not save signal");
			return false;
		}
		await host.bumpRevisionTx(tx);
		return true;
	});
	if (inserted) host.emitCommit();
	return inserted ? "delivered" : "duplicate";
}

export async function consumeSignal<T extends JsonValue = JsonValue>(
	host: StoreHost,
	runId: string,
	targets: readonly { readonly signal: string; readonly key: string }[],
	options?: { readonly consumerKey?: string },
): Promise<SignalBufferOutcome<T>> {
	const consumerKey = options?.consumerKey;
	const subscriptions = captureSignalTargets(runId, targets, consumerKey);
	if (subscriptions.length === 0) return undefined;
	const res = await host.writeTransaction<{ outcome: SignalBufferOutcome<T>; changed: boolean }>(async (tx) => {
		const result = await tx.query<{
			signal: string;
			key: string;
			payload_json: string;
			consumed: number | string;
		}>(
			`WITH locked AS (
				SELECT s.signal, s.key, s.payload_json, s.consumed, s.consumed_by, target.priority
				FROM ${host.prefix}signals s
				JOIN jsonb_array_elements($2::jsonb) WITH ORDINALITY AS target(item, priority)
				  ON s.signal = target.item->>'signal' AND s.key = target.item->>'key'
				WHERE s.run_id = $1 ORDER BY s.signal, s.key FOR UPDATE OF s
			)
			SELECT signal, key, payload_json, consumed FROM locked WHERE consumed = 0 OR consumed_by = $3
			ORDER BY consumed DESC, priority LIMIT 1`,
			[runId, JSON.stringify(subscriptions), consumerKey ?? null],
		);
		const found = result.rows[0];
		if (!found) return { outcome: undefined, changed: false };
		const { signal, key } = found;
		const changed = toNumber(found.consumed) === 0;
		if (changed) {
			await tx.query(
				`UPDATE ${host.prefix}signals SET consumed = 1, consumed_by = $1 WHERE run_id = $2 AND signal = $3 AND key = $4`,
				[consumerKey ?? null, runId, signal, key],
			);
			await host.bumpRevisionTx(tx);
		}
		return { outcome: { kind: "signal", signal, key, value: parseJson(found.payload_json) as T }, changed };
	});
	if (res.changed) host.emitCommit();
	return res.outcome;
}

export async function putProgress(
	host: StoreHost,
	conversationId: ConversationId,
	runId: string,
	key: string,
	payload: StreamProgressPayload,
	options?: { readonly now?: number },
): Promise<void> {
	const record = snapshotProgress(conversationId, runId, key, payload, options?.now);
	await write(
		host,
		`INSERT INTO ${host.prefix}progress (conversation_id, run_id, progress_key, payload_json, updated_at)
		 VALUES ($1, $2, $3, $4, $5)
		 ON CONFLICT (conversation_id, run_id, progress_key)
		 DO UPDATE SET payload_json = EXCLUDED.payload_json, updated_at = EXCLUDED.updated_at RETURNING run_id`,
		[conversationId, runId, key, JSON.stringify(record.payload), record.updatedAt],
	);
}

export async function getProgress(
	sql: PostgresExecutor,
	prefix: string,
	conversationId: ConversationId,
	runId: string,
	key: string,
): Promise<StreamProgressRecord | undefined> {
	validateProgressAddress(runId, key);
	const row = (
		await sql.query<PgProgressRow>(
			`SELECT * FROM ${prefix}progress WHERE conversation_id = $1 AND run_id = $2 AND progress_key = $3`,
			[conversationId, runId, key],
		)
	).rows[0];
	return row ? decodeProgress(row) : undefined;
}

export async function listProgress(
	sql: PostgresExecutor,
	prefix: string,
	conversationId: ConversationId,
	{ runId }: { readonly runId?: string } = {},
): Promise<readonly StreamProgressRecord[]> {
	if (runId !== undefined) validateProgressAddress(runId);
	const result = await sql.query<PgProgressRow>(
		`SELECT * FROM ${prefix}progress WHERE conversation_id = $1 AND ($2::text IS NULL OR run_id = $2)
		 ORDER BY updated_at, progress_key COLLATE "C", run_id COLLATE "C"`,
		[conversationId, runId ?? null],
	);
	return result.rows.map(decodeProgress);
}

export async function deleteProgress(
	host: StoreHost,
	conversationId: ConversationId,
	runId: string,
	key?: string,
): Promise<void> {
	validateProgressAddress(runId, key);
	await write(
		host,
		`DELETE FROM ${host.prefix}progress WHERE conversation_id = $1 AND run_id = $2 AND ($3::text IS NULL OR progress_key = $3) RETURNING 1`,
		[conversationId, runId, key ?? null],
	);
}

export async function pruneMaintenanceData(
	host: StoreHost,
	options?: {
		readonly maxAgeMs?: number;
		readonly now?: number;
	},
): Promise<{ readonly memosDeleted: number; readonly idempotencyDeleted: number }> {
	const now = options?.now ?? Date.now();
	const maxAgeMs = Math.max(0, options?.maxAgeMs ?? 7 * 24 * 60 * 60 * 1000);
	const cutoff = now - maxAgeMs;
	return host.writeTransaction(async (tx) => {
		const active = await tx.query(
			`SELECT 1 FROM ${host.prefix}conversations WHERE active_run_json IS NOT NULL LIMIT 1`,
		);
		if (active.rows.length) return { memosDeleted: 0, idempotencyDeleted: 0 };
		const {
			rows: [counts],
		} = await tx.query<{ memos: number | string; retries: number | string }>(
			`WITH old_memos AS (DELETE FROM ${host.prefix}memos WHERE created_at <= $1 RETURNING 1),
 old_retries AS (DELETE FROM ${host.prefix}idempotency WHERE scope <> 'conv_create' AND created_at <= $1 RETURNING 1)
 SELECT (SELECT COUNT(*) FROM old_memos) AS memos,(SELECT COUNT(*) FROM old_retries) AS retries`,
			[cutoff],
		);
		return { memosDeleted: toNumber(counts?.memos), idempotencyDeleted: toNumber(counts?.retries) };
	});
}
