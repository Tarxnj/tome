import { parseUsage } from "../record-validation.ts";
import { requireStored } from "../require-stored.ts";
import type { Usage } from "@tome/ai";
import type { SqliteExecutor } from "@tome/spine/sqlite";
import { parseJson, copyJson, type JsonValue } from "@tome/spine/json";
import { EntryNotVisible } from "../../errors.ts";
import type { ConversationId, EntryId } from "../../conversations/record-ids.ts";
import type { ForkStatePolicy, UsageState } from "../../conversations/conversation-records.ts";
import { addUsage, validateStorageKey, cloneJson, readForkPolicy } from "../submission-admission.ts";
import type { ConvRow } from "./conversation-schema.ts";
import type { StoreHost } from "./store-host.ts";
import { historySegments, segmentWhere } from "./entry-history.ts";

export async function recordUsageTx(
	host: StoreHost,
	tx: SqliteExecutor,
	conversationId: ConversationId,
	bucket: "models" | "tools",
	key: string,
	usage: Usage,
): Promise<void> {
	const existing = await tx.get<{ usage_json: string }>(
		`SELECT usage_json FROM ${host.prefix}usage WHERE conversation_id = ? AND bucket = ? AND key = ?`,
		conversationId,
		bucket,
		key,
	);
	const next = addUsage(existing ? parseUsage(existing.usage_json) : undefined, usage);
	await tx.run(
		`INSERT INTO ${host.prefix}usage (conversation_id, bucket, key, usage_json) VALUES (?, ?, ?, ?)
			 ON CONFLICT(conversation_id, bucket, key) DO UPDATE SET usage_json = excluded.usage_json`,
		conversationId,
		bucket,
		key,
		JSON.stringify(next),
	);
}

export async function resolveAsOfStateTx(
	host: StoreHost,
	tx: SqliteExecutor,
	ownerConvId: number,
	namespace: string,
	maxSeq: number,
): Promise<{ fork_policy: string; value_json: string } | undefined> {
	let cur: number | null = ownerConvId;
	let seqLimit = maxSeq;
	while (cur !== null) {
		const row = await tx.get<{ fork_policy: string; value_json: string }>(
			`SELECT fork_policy, value_json FROM ${host.prefix}state WHERE conversation_id = ? AND namespace = ? AND seq <= ? ORDER BY seq DESC LIMIT 1`,
			cur,
			namespace,
			seqLimit,
		);
		if (row) {
			const policy = readForkPolicy(row.fork_policy);
			return cur === ownerConvId || policy === "asOf" ? row : undefined;
		}
		const conv: ConvRow | undefined = await tx.get<ConvRow>(
			`SELECT * FROM ${host.prefix}conversations WHERE id = ?`,
			cur,
		);
		if (!conv || conv.parent_id === null || conv.fork_at_entry_id === null) break;
		const forkEntry: { conversation_id: number; seq: number } | undefined = await tx.get<{
			conversation_id: number;
			seq: number;
		}>(`SELECT conversation_id, seq FROM ${host.prefix}entries WHERE id = ?`, conv.fork_at_entry_id);
		if (!forkEntry) break;
		cur = conv.parent_id;
		seqLimit = Math.min(seqLimit, forkEntry.seq);
	}
	return undefined;
}

async function currentState<T>(
	host: StoreHost,
	tx: SqliteExecutor,
	conversationId: ConversationId,
	namespace: string,
): Promise<T | undefined> {
	const row = await tx.get<{ fork_policy: string; value_json: string }>(
		`SELECT fork_policy, value_json FROM ${host.prefix}state WHERE conversation_id = ? AND namespace = ? ORDER BY seq DESC LIMIT 1`,
		conversationId,
		namespace,
	);
	if (!row) return;
	readForkPolicy(row.fork_policy);
	return parseJson(row.value_json) as T;
}
export async function getState<T = JsonValue>(
	host: StoreHost,
	conversationId: ConversationId,
	namespace: string,
	{ atEntryId }: { readonly atEntryId?: EntryId } = {},
): Promise<T | undefined> {
	validateStorageKey(namespace, "State namespace");
	return host.db.readTransaction(async (tx) => {
		await host.requireConvRow(tx, conversationId);
		if (atEntryId === undefined) {
			return currentState<T>(host, tx, conversationId, namespace);
		}
		const segments = await historySegments(host, tx, conversationId);
		const where = segmentWhere(segments);
		const target = await tx.get<{ conversation_id: number; seq: number }>(
			`SELECT conversation_id, seq FROM ${host.prefix}entries WHERE ${where.sql} AND id = ?`,
			...where.params,
			atEntryId,
		);
		if (!target) throw new EntryNotVisible(conversationId, atEntryId);
		const row = await resolveAsOfStateTx(host, tx, conversationId, namespace, target.seq);
		return row ? (parseJson(row.value_json) as T) : undefined;
	});
}

export async function listStateNamespaces(host: StoreHost, conversationId: ConversationId): Promise<readonly string[]> {
	return host.db.readTransaction(async (tx) => {
		await host.requireConvRow(tx, conversationId);
		const rows = await tx.all<{ namespace: string }>(
			`SELECT DISTINCT namespace FROM ${host.prefix}state WHERE conversation_id = ? ORDER BY namespace ASC`,
			conversationId,
		);
		return rows.map((r) => r.namespace);
	});
}

export async function putState<T = JsonValue>(
	host: StoreHost,
	conversationId: ConversationId,
	namespace: string,
	input: T,
	request?: { readonly forkPolicy?: ForkStatePolicy; readonly idempotencyKey?: string },
): Promise<void> {
	validateStorageKey(namespace, "State namespace");
	const value = cloneJson(input),
		options = { ...request };
	if (options?.idempotencyKey !== undefined) validateStorageKey(options.idempotencyKey, "Idempotency key");
	await host.write(async (tx) => {
		await putStateTx(host, tx, conversationId, namespace, value, options);
	});
}

async function putStateTx<T = JsonValue>(
	host: StoreHost,
	tx: SqliteExecutor,
	conversationId: ConversationId,
	namespace: string,
	value: T,
	options?: { readonly forkPolicy?: ForkStatePolicy; readonly idempotencyKey?: string },
): Promise<void> {
	await host.requireConvRow(tx, conversationId);

	if (options?.idempotencyKey !== undefined) {
		const scope = `state:${conversationId}:${namespace}`;
		const existing = await tx.get<{ result_json: string }>(
			`SELECT result_json FROM ${host.prefix}idempotency WHERE scope = ? AND idempotency_key = ?`,
			scope,
			options.idempotencyKey,
		);
		if (existing) return;
		await tx.run(
			`INSERT INTO ${host.prefix}idempotency (scope, idempotency_key, result_json) VALUES (?, ?, ?)`,
			scope,
			options.idempotencyKey,
			JSON.stringify({ value }),
		);
	}
	let forkPolicy: ForkStatePolicy;
	if (options?.forkPolicy !== undefined) {
		forkPolicy = readForkPolicy(options.forkPolicy);
	} else {
		const prev = await tx.get<{ fork_policy: string }>(
			`SELECT fork_policy FROM ${host.prefix}state WHERE conversation_id = ? AND namespace = ? ORDER BY seq DESC LIMIT 1`,
			conversationId,
			namespace,
		);
		forkPolicy = prev ? readForkPolicy(prev.fork_policy) : "asOf";
	}
	if (forkPolicy !== "asOf") {
		await tx.run(
			`DELETE FROM ${host.prefix}state WHERE conversation_id = ? AND namespace = ? AND fork_policy != 'asOf'`,
			conversationId,
			namespace,
		);
	}
	const seq = await host.nextCounter(tx, "seq");
	await tx.run(
		`INSERT INTO ${host.prefix}state (conversation_id, namespace, seq, fork_policy, value_json) VALUES (?, ?, ?, ?, ?)
			 ON CONFLICT(conversation_id, namespace, seq) DO UPDATE SET fork_policy = excluded.fork_policy, value_json = excluded.value_json`,
		conversationId,
		namespace,
		seq,
		forkPolicy,
		JSON.stringify(value),
	);
}

export async function updateState<T = JsonValue>(
	host: StoreHost,
	conversationId: ConversationId,
	namespace: string,
	updater: (current: T | undefined) => T | undefined,
	options?: { readonly forkPolicy?: ForkStatePolicy; readonly idempotencyKey?: string },
): Promise<T | undefined> {
	validateStorageKey(namespace, "State namespace");
	options = { ...options };
	if (options.idempotencyKey !== undefined) validateStorageKey(options.idempotencyKey, "Idempotency key");
	return host.write(async (tx) => {
		await host.requireConvRow(tx, conversationId);
		const current = await currentState<T>(host, tx, conversationId, namespace);
		if (options.idempotencyKey !== undefined) {
			const scope = `state:${conversationId}:${namespace}`;
			const existing = await tx.get<{ result_json: string }>(
				`SELECT result_json FROM ${host.prefix}idempotency WHERE scope = ? AND idempotency_key = ?`,
				scope,
				options.idempotencyKey,
			);
			if (existing) {
				if (existing.result_json === "true") return current;
				const parsed = parseJson(existing.result_json);
				if (
					!parsed ||
					typeof parsed !== "object" ||
					Array.isArray(parsed) ||
					(!Object.hasOwn(parsed, "value") && Object.keys(parsed).length !== 0)
				)
					throw new TypeError("Invalid cached state update");
				return parsed.value as T | undefined;
			}
		}
		const proposed = updater(current === undefined ? undefined : cloneJson(current));
		const next = proposed === undefined ? undefined : cloneJson(proposed);
		if (next === undefined) {
			if (options.idempotencyKey !== undefined) {
				const scope = `state:${conversationId}:${namespace}`;
				await tx.run(
					`INSERT OR IGNORE INTO ${host.prefix}idempotency (scope, idempotency_key, result_json) VALUES (?, ?, ?)`,
					scope,
					options.idempotencyKey,
					JSON.stringify(current === undefined ? {} : { value: current }),
				);
			}
			return current;
		}
		await putStateTx(host, tx, conversationId, namespace, next, options);
		return next;
	});
}

export async function updateStateWithMemo<T = JsonValue, M = JsonValue>(
	host: StoreHost,
	conversationId: ConversationId,
	namespace: string,
	updater: (current: T | undefined) => T | undefined,
	memo: { readonly scopeKey: string; readonly value: M },
	options?: { readonly forkPolicy?: ForkStatePolicy },
): Promise<{ readonly value: T | undefined; readonly memo: M; readonly created: boolean }> {
	validateStorageKey(namespace, "State namespace");
	const scopeKey = memo.scopeKey;
	validateStorageKey(scopeKey, "Memo scope key");
	const value = cloneJson(memo.value);
	options = { ...options };
	return host.write(async (tx) => {
		await host.requireConvRow(tx, conversationId);
		const current = await currentState<T>(host, tx, conversationId, namespace);
		const existing = await tx.get<{ value_json: string }>(
			`SELECT value_json FROM ${host.prefix}memos WHERE scope_key = ?`,
			scopeKey,
		);
		if (existing) return { value: current, memo: parseJson(existing.value_json) as M, created: false };
		const proposed = updater(current === undefined ? undefined : cloneJson(current));
		const next = proposed === undefined ? undefined : cloneJson(proposed);
		if (next !== undefined) await putStateTx(host, tx, conversationId, namespace, next, options);
		await tx.run(
			`INSERT INTO ${host.prefix}memos (scope_key, value_json) VALUES (?, ?)`,
			scopeKey,
			JSON.stringify(value),
		);
		return {
			value: next === undefined ? current : next,
			memo: value,
			created: true,
		};
	});
}

export async function recordUsage(
	host: StoreHost,
	conversationId: ConversationId,
	bucket: "models" | "tools",
	key: string,
	usage: Usage,
	options?: { readonly idempotencyKey?: string },
): Promise<void> {
	validateStorageKey(key, "Usage key");
	const idempotencyKey = options?.idempotencyKey;
	if (idempotencyKey !== undefined) validateStorageKey(idempotencyKey, "Idempotency key");
	usage = cloneJson(usage);
	await host.write(async (tx) => {
		await host.requireConvRow(tx, conversationId);
		if (idempotencyKey !== undefined) {
			const scope = `usage:${conversationId}:${bucket}:${key}`;
			const existing = await tx.get<{ result_json: string }>(
				`SELECT result_json FROM ${host.prefix}idempotency WHERE scope = ? AND idempotency_key = ?`,
				scope,
				idempotencyKey,
			);
			if (existing) return;
			await tx.run(
				`INSERT INTO ${host.prefix}idempotency (scope, idempotency_key, result_json) VALUES (?, ?, 'true')`,
				scope,
				idempotencyKey,
			);
		}
		await recordUsageTx(host, tx, conversationId, bucket, key, usage);
	});
}

export async function getUsage(host: StoreHost, conversationId: ConversationId): Promise<UsageState> {
	await host.requireConvRow(host.db, conversationId);
	const rows = await host.db.all<{ bucket: string; key: string; usage_json: string }>(
		`SELECT bucket, key, usage_json FROM ${host.prefix}usage WHERE conversation_id = ?`,
		conversationId,
	);
	const models: Record<string, Usage> = Object.create(null);
	const tools: Record<string, Usage> = Object.create(null);
	for (const row of rows) {
		const parsed = parseUsage(row.usage_json);
		if (row.bucket === "models") models[row.key] = parsed;
		else if (row.bucket === "tools") tools[row.key] = parsed;
	}
	return { models: { ...models }, tools: { ...tools } };
}

export async function getMemo<T = JsonValue>(host: StoreHost, scopeKey: string): Promise<T | undefined> {
	validateStorageKey(scopeKey, "Memo scope key");
	const row = await host.db.get<{ value_json: string }>(
		`SELECT value_json FROM ${host.prefix}memos WHERE scope_key = ?`,
		scopeKey,
	);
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
	const encoded = JSON.stringify(copyJson(value, { omitUndefinedProperties: true }));
	return host.write(async (tx) => {
		if (ifAbsent) {
			await tx.run(
				`INSERT OR IGNORE INTO ${host.prefix}memos (scope_key, value_json) VALUES (?, ?)`,
				scopeKey,
				encoded,
			);
			const row = await tx.get<{ value_json: string }>(
				`SELECT value_json FROM ${host.prefix}memos WHERE scope_key = ?`,
				scopeKey,
			);
			return parseJson(requireStored(row, "memo").value_json) as T;
		}
		await tx.run(
			`INSERT INTO ${host.prefix}memos (scope_key, value_json) VALUES (?, ?)
				 ON CONFLICT(scope_key) DO UPDATE SET value_json = excluded.value_json`,
			scopeKey,
			encoded,
		);
		return parseJson(encoded) as T;
	});
}
