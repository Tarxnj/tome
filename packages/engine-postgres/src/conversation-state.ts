import {
	EntryNotVisible,
	conversationId as parseConversationId,
	type ConversationId,
	type EntryId,
	type ForkStatePolicy,
	type UsageState,
} from "@tome/agent";
import { parseUsage, addUsage, validateStorageKey, readForkPolicy } from "@tome/agent/store/records";
import type { PgConversationRow, PgStateRow } from "./conversation-records.ts";
import type { Usage } from "@tome/ai";
import { cloneJson, parseJson, type JsonValue } from "@tome/spine/json";
import { toNumber, type PostgresExecutor } from "./database.ts";
import type { StoreHost } from "./store-host.ts";

export async function resolveAsOfStateTx(
	host: StoreHost,
	tx: PostgresExecutor,
	ownerConvId: ConversationId,
	namespace: string,
	maxSeq: number,
): Promise<{ readonly seq: number; readonly value: JsonValue; readonly forkPolicy: ForkStatePolicy } | undefined> {
	let cur: ConversationId | undefined = ownerConvId;
	let seqLimit = maxSeq;
	while (cur !== undefined) {
		const row = (
			await tx.query<PgStateRow>(
				`SELECT * FROM ${host.prefix}state
					 WHERE conversation_id = $1 AND namespace = $2 AND seq <= $3
					 ORDER BY seq DESC LIMIT 1`,
				[cur, namespace, seqLimit],
			)
		).rows[0];
		if (row) {
			const policy = readForkPolicy(row.fork_policy);
			if (cur === ownerConvId || policy === "asOf") {
				return { seq: toNumber(row.seq), value: parseJson(row.value_json), forkPolicy: policy };
			}
			return undefined;
		}
		const convRow: PgConversationRow | undefined = (
			await tx.query<PgConversationRow>(`SELECT * FROM ${host.prefix}conversations WHERE id = $1`, [cur])
		).rows[0];
		if (!convRow || convRow.parent_id === null || convRow.fork_at_entry_id === null) break;
		const forkEntry = (
			await tx.query<{ seq: number | string }>(`SELECT seq FROM ${host.prefix}entries WHERE id = $1`, [
				toNumber(convRow.fork_at_entry_id),
			])
		).rows[0];
		if (!forkEntry) break;
		cur = parseConversationId(toNumber(convRow.parent_id));
		seqLimit = Math.min(seqLimit, toNumber(forkEntry.seq));
	}
	return undefined;
}

type StateWriteOptions = { readonly forkPolicy?: ForkStatePolicy; readonly idempotencyKey?: string };

export function snapshotStateOptions(request?: StateWriteOptions): StateWriteOptions {
	const options = { ...request };
	if (options.idempotencyKey !== undefined) validateStorageKey(options.idempotencyKey, "Idempotency key");
	return options;
}

export async function putStateTx<T>(
	host: StoreHost,
	tx: PostgresExecutor,
	conversationId: ConversationId,
	namespace: string,
	value: T,
	options?: StateWriteOptions,
): Promise<void> {
	validateStorageKey(namespace, "State namespace");
	await host.requireConversationTx(tx, conversationId);
	const idKey =
		options?.idempotencyKey === undefined
			? undefined
			: JSON.stringify([conversationId, namespace, options.idempotencyKey]);
	if (idKey !== undefined) {
		const hit = (
			await tx.query<{ result_json: string }>(
				`SELECT result_json FROM ${host.prefix}idempotency WHERE scope = 'state' AND idempotency_key = $1`,
				[idKey],
			)
		).rows[0];
		if (hit) return;
	}
	const latest = (
		await tx.query<{ fork_policy: string }>(
			`SELECT fork_policy FROM ${host.prefix}state WHERE conversation_id = $1 AND namespace = $2 ORDER BY seq DESC LIMIT 1`,
			[conversationId, namespace],
		)
	).rows[0];
	const forkPolicy = readForkPolicy(options?.forkPolicy ?? latest?.fork_policy ?? "asOf");
	const seq = await host.nextCounterTx(tx, "seq");
	if (forkPolicy !== "asOf") {
		await tx.query(
			`DELETE FROM ${host.prefix}state WHERE conversation_id = $1 AND namespace = $2 AND fork_policy <> 'asOf'`,
			[conversationId, namespace],
		);
	}
	await tx.query(
		`INSERT INTO ${host.prefix}state (conversation_id, namespace, seq, fork_policy, value_json) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (conversation_id,namespace,seq) DO UPDATE SET fork_policy=excluded.fork_policy,value_json=excluded.value_json`,
		[conversationId, namespace, seq, forkPolicy, JSON.stringify(value)],
	);
	if (idKey !== undefined) {
		await tx.query(
			`INSERT INTO ${host.prefix}idempotency (scope, idempotency_key, result_json) VALUES ('state', $1, $2) ON CONFLICT DO NOTHING`,
			[idKey, JSON.stringify({ defined: true, value })],
		);
	}
	await host.bumpRevisionTx(tx);
}

export async function recordUsageTx(
	host: StoreHost,
	tx: PostgresExecutor,
	conversationId: ConversationId,
	bucket: "models" | "tools",
	key: string,
	usage: Usage,
	idempotencyKey?: string,
): Promise<void> {
	validateStorageKey(key, "Usage key");
	const idKey =
		idempotencyKey === undefined ? undefined : JSON.stringify([conversationId, bucket, key, idempotencyKey]);
	if (idKey !== undefined) {
		const hit = (
			await tx.query<{ result_json: string }>(
				`SELECT result_json FROM ${host.prefix}idempotency WHERE scope = 'usage' AND idempotency_key = $1`,
				[idKey],
			)
		).rows[0];
		if (hit) return;
	}
	const existing = (
		await tx.query<{ usage_json: string }>(
			`SELECT usage_json FROM ${host.prefix}usage WHERE conversation_id = $1 AND bucket = $2 AND key = $3 FOR UPDATE`,
			[conversationId, bucket, key],
		)
	).rows[0];
	const next = addUsage(existing ? parseUsage(existing.usage_json) : undefined, usage);
	await tx.query(
		`INSERT INTO ${host.prefix}usage (conversation_id, bucket, key, usage_json) VALUES ($1, $2, $3, $4)
			 ON CONFLICT (conversation_id, bucket, key) DO UPDATE SET usage_json = EXCLUDED.usage_json`,
		[conversationId, bucket, key, JSON.stringify(next)],
	);
	if (idKey !== undefined) {
		await tx.query(
			`INSERT INTO ${host.prefix}idempotency (scope, idempotency_key, result_json) VALUES ('usage', $1, 'true') ON CONFLICT DO NOTHING`,
			[idKey],
		);
	}
}

export async function getStateTx<T = JsonValue>(
	host: StoreHost,
	tx: PostgresExecutor,
	conversationId: ConversationId,
	namespace: string,
	{ atEntryId }: { readonly atEntryId?: EntryId } = {},
): Promise<T | undefined> {
	validateStorageKey(namespace, "State namespace");
	await host.requireConversationTx(tx, conversationId);
	if (atEntryId === undefined) {
		const row = (
			await tx.query<PgStateRow>(
				`SELECT * FROM ${host.prefix}state WHERE conversation_id = $1 AND namespace = $2 ORDER BY seq DESC LIMIT 1`,
				[conversationId, namespace],
			)
		).rows[0];
		if (!row) return undefined;
		readForkPolicy(row.fork_policy);
		return parseJson(row.value_json) as T;
	}
	const target = await host.entryTx(tx, conversationId, atEntryId);
	if (!target) throw new EntryNotVisible(conversationId, atEntryId);
	const chosen = await resolveAsOfStateTx(host, tx, conversationId, namespace, target.seq);
	return chosen?.value as T | undefined;
}

export async function getState<T = JsonValue>(
	host: StoreHost,
	conversationId: ConversationId,
	namespace: string,
	request?: { readonly atEntryId?: EntryId },
): Promise<T | undefined> {
	const options = { ...request };
	return host.db.transaction((tx) => getStateTx<T>(host, tx, conversationId, namespace, options));
}

export async function listStateNamespaces(host: StoreHost, conversationId: ConversationId): Promise<readonly string[]> {
	return host.db.transaction(async (tx) => {
		await host.requireConversationTx(tx, conversationId);
		const rows = (
			await tx.query<{ namespace: string }>(
				`SELECT DISTINCT namespace COLLATE "C" AS namespace FROM ${host.prefix}state WHERE conversation_id = $1 ORDER BY namespace`,
				[conversationId],
			)
		).rows;
		return rows.map((r) => r.namespace);
	});
}

export async function putState<T = JsonValue>(
	host: StoreHost,
	conversationId: ConversationId,
	namespace: string,
	input: T,
	request?: StateWriteOptions,
): Promise<void> {
	const value = cloneJson(input);
	const options = snapshotStateOptions(request);
	await host.writeTransaction(async (tx) => {
		await host.lockConversationTx(tx, conversationId);
		await putStateTx(host, tx, conversationId, namespace, value, options);
	});
	host.emitCommit();
}

export async function updateStateTx<T = JsonValue>(
	host: StoreHost,
	tx: PostgresExecutor,
	conversationId: ConversationId,
	namespace: string,
	updater: (current: T | undefined) => T | undefined,
	options?: StateWriteOptions,
): Promise<T | undefined> {
	validateStorageKey(namespace, "State namespace");
	await host.lockConversationTx(tx, conversationId);
	const idKey =
		options?.idempotencyKey === undefined
			? undefined
			: JSON.stringify([conversationId, namespace, options.idempotencyKey]);
	if (idKey !== undefined) {
		const hit = (
			await tx.query<{ result_json: string }>(
				`SELECT result_json FROM ${host.prefix}idempotency WHERE scope = 'state' AND idempotency_key = $1`,
				[idKey],
			)
		).rows[0];
		if (hit) {
			const parsed = parseJson(hit.result_json);
			if (
				!parsed ||
				typeof parsed !== "object" ||
				Array.isArray(parsed) ||
				parsed.defined !== Object.hasOwn(parsed, "value")
			)
				throw new TypeError("Invalid cached state update");
			return parsed.value as T | undefined;
		}
	}
	const current = await getStateTx<T>(host, tx, conversationId, namespace);
	const next = updater(current === undefined ? undefined : cloneJson(current));
	if (next === undefined) {
		if (idKey !== undefined) {
			await tx.query(
				`INSERT INTO ${host.prefix}idempotency (scope, idempotency_key, result_json) VALUES ('state', $1, $2) ON CONFLICT DO NOTHING`,
				[
					idKey,
					JSON.stringify({
						defined: current !== undefined,
						...(current === undefined ? {} : { value: current }),
					}),
				],
			);
		}
		return current;
	}
	const cloned = cloneJson(next);
	await putStateTx(host, tx, conversationId, namespace, cloned, {
		...(options?.forkPolicy === undefined ? {} : { forkPolicy: options.forkPolicy }),
	});
	if (idKey !== undefined) {
		await tx.query(
			`INSERT INTO ${host.prefix}idempotency (scope, idempotency_key, result_json) VALUES ('state', $1, $2) ON CONFLICT DO NOTHING`,
			[idKey, JSON.stringify({ defined: true, value: cloned })],
		);
	}
	return cloned;
}

export async function updateState<T = JsonValue>(
	host: StoreHost,
	conversationId: ConversationId,
	namespace: string,
	updater: (current: T | undefined) => T | undefined,
	request?: StateWriteOptions,
): Promise<T | undefined> {
	const options = snapshotStateOptions(request);
	const res = await host.writeTransaction((tx) =>
		updateStateTx<T>(host, tx, conversationId, namespace, updater, options),
	);
	host.emitCommit();
	return res;
}

async function claimMemo<T>(host: StoreHost, tx: PostgresExecutor, scopeKey: string, value: T) {
	const inserted = await tx.query(
		`INSERT INTO ${host.prefix}memos (scope_key, value_json, created_at) VALUES ($1, $2, $3)
		 ON CONFLICT (scope_key) DO NOTHING RETURNING scope_key`,
		[scopeKey, JSON.stringify(value), Date.now()],
	);
	if (inserted.rows.length) return { created: true, memo: value };
	const previous = await tx.query<{ value_json: string }>(
		`SELECT value_json FROM ${host.prefix}memos WHERE scope_key = $1`,
		[scopeKey],
	);
	const row = previous.rows[0];
	if (!row) throw new Error("Missing memo after insert");
	return { created: false, memo: parseJson(row.value_json) as T };
}

export async function updateStateWithMemo<T = JsonValue, M = JsonValue>(
	host: StoreHost,
	conversationId: ConversationId,
	namespace: string,
	updater: (current: T | undefined) => T | undefined,
	memo: { readonly scopeKey: string; readonly value: M },
	request?: { readonly forkPolicy?: ForkStatePolicy },
): Promise<{ readonly value: T | undefined; readonly memo: M; readonly created: boolean }> {
	validateStorageKey(namespace, "State namespace");
	const { scopeKey, value } = memo;
	validateStorageKey(scopeKey, "Memo scope key");
	const clonedMemo = cloneJson(value);
	const options = { ...request };
	const res = await host.writeTransaction(async (tx) => {
		await host.lockConversationTx(tx, conversationId);
		const current = await getStateTx<T>(host, tx, conversationId, namespace);
		const claim = await claimMemo(host, tx, scopeKey, clonedMemo);
		if (!claim.created) return { value: current, ...claim };
		const updated = updater(current === undefined ? undefined : cloneJson(current));
		const next = updated === undefined ? undefined : cloneJson(updated);
		if (next !== undefined) await putStateTx(host, tx, conversationId, namespace, next, options);
		else await host.bumpRevisionTx(tx);
		return { value: next === undefined ? current : next, ...claim };
	});
	if (res.created) host.emitCommit();
	return res;
}

export async function recordUsage(
	host: StoreHost,
	conversationId: ConversationId,
	bucket: "models" | "tools",
	key: string,
	input: Usage,
	options?: { readonly idempotencyKey?: string },
): Promise<void> {
	const idempotencyKey = options?.idempotencyKey;
	if (idempotencyKey !== undefined) validateStorageKey(idempotencyKey, "Idempotency key");
	const usage = cloneJson(input);
	await host.writeTransaction(async (tx) => {
		await host.lockConversationTx(tx, conversationId);
		await recordUsageTx(host, tx, conversationId, bucket, key, usage, idempotencyKey);
		await host.bumpRevisionTx(tx);
	});
	host.emitCommit();
}

export async function getUsageTx(
	host: StoreHost,
	tx: PostgresExecutor,
	conversationId: ConversationId,
): Promise<UsageState> {
	await host.requireConversationTx(tx, conversationId);
	const rows = (
		await tx.query<{ bucket: string; key: string; usage_json: string }>(
			`SELECT bucket, key, usage_json FROM ${host.prefix}usage WHERE conversation_id = $1`,
			[conversationId],
		)
	).rows;
	const models: [string, Usage][] = [];
	const tools: [string, Usage][] = [];
	for (const row of rows) {
		const parsed = parseUsage(row.usage_json);
		if (row.bucket === "models") models.push([row.key, parsed]);
		else if (row.bucket === "tools") tools.push([row.key, parsed]);
	}
	return { models: Object.fromEntries(models), tools: Object.fromEntries(tools) };
}

export async function getUsage(host: StoreHost, conversationId: ConversationId): Promise<UsageState> {
	return host.db.transaction((tx) => getUsageTx(host, tx, conversationId));
}

export async function getMemo<T = JsonValue>(host: StoreHost, scopeKey: string): Promise<T | undefined> {
	validateStorageKey(scopeKey, "Memo scope key");
	const row = (
		await host.db.query<{ value_json: string }>(`SELECT value_json FROM ${host.prefix}memos WHERE scope_key = $1`, [
			scopeKey,
		])
	).rows[0];
	return row ? (parseJson(row.value_json) as T) : undefined;
}

export async function putMemo<T = JsonValue>(
	host: StoreHost,
	scopeKey: string,
	value: T,
	options?: { readonly ifAbsent?: boolean },
): Promise<T> {
	validateStorageKey(scopeKey, "Memo scope key");
	const ifAbsent = options?.ifAbsent;
	const saved = cloneJson(value);
	const res = await host.writeTransaction(async (tx) => {
		if (ifAbsent) {
			const claim = await claimMemo(host, tx, scopeKey, saved);
			if (claim.created) await host.bumpRevisionTx(tx);
			return claim;
		}
		await tx.query(
			`INSERT INTO ${host.prefix}memos (scope_key, value_json, created_at) VALUES ($1, $2, $3)
				 ON CONFLICT (scope_key) DO UPDATE SET value_json = EXCLUDED.value_json, created_at = EXCLUDED.created_at`,
			[scopeKey, JSON.stringify(saved), Date.now()],
		);
		await host.bumpRevisionTx(tx);
		return { created: true, memo: saved };
	});
	if (res.created) host.emitCommit();
	return res.memo;
}
