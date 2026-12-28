import { compareRecordKeys } from "@tome/core/engine";
import { requireStored } from "./require-stored.ts";
import type { Usage } from "@tome/ai";
import { copyJson, type JsonValue } from "@tome/spine/json";
import { EntryNotVisible } from "../errors.ts";
import type { ConversationId, EntryId } from "../conversations/record-ids.ts";
import type { ForkStatePolicy, UsageState } from "../conversations/conversation-records.ts";
import { addUsage, validateStorageKey, cloneJson, readForkPolicy } from "./submission-admission.ts";
import type { MemoryRecords } from "./memory-records.ts";

function copyStored<T>(value: JsonValue | undefined): T | undefined {
	return value === undefined ? undefined : (copyJson(value) as T);
}

export async function getState<T = JsonValue>(
	host: MemoryRecords,
	conversationId: ConversationId,
	namespace: string,
	options?: { readonly atEntryId?: EntryId },
): Promise<T | undefined> {
	validateStorageKey(namespace, "State namespace");
	host.checkActive();
	host.requireConversation(conversationId);
	if (options?.atEntryId === undefined)
		return copyStored<T>(host.states.get(conversationId)?.get(namespace)?.at(-1)?.value);
	const target = host.visibleEntry(conversationId, options.atEntryId);
	if (!target) throw new EntryNotVisible(conversationId, options.atEntryId);
	return copyStored<T>(host.resolveAsOfState(conversationId, namespace, target.seq)?.value);
}

export async function listStateNamespaces(
	host: MemoryRecords,
	conversationId: ConversationId,
): Promise<readonly string[]> {
	host.checkActive();
	host.requireConversation(conversationId);
	const map = requireStored(host.states.get(conversationId), "state index");
	return [...map.keys()].sort(compareRecordKeys);
}

// An updater or a proxy encountered during JSON validation can write to the same store.
function stage<T>(host: MemoryRecords, read: () => T): T {
	const revision = host.revision;
	const value = read();
	if (host.revision !== revision) throw new Error("State changed during state update");
	return value;
}

function updatedValue<T>(
	host: MemoryRecords,
	stored: JsonValue | undefined,
	updater: (current: T | undefined) => T | undefined,
) {
	return stage(host, () => {
		const proposed = updater(copyStored<T>(stored));
		return proposed === undefined ? undefined : copyJson(proposed, { omitUndefinedProperties: true });
	});
}

function stateKey(conversationId: ConversationId, namespace: string, idempotencyKey?: string) {
	return idempotencyKey === undefined ? undefined : JSON.stringify([conversationId, namespace, idempotencyKey]);
}

export async function putState<T = JsonValue>(
	host: MemoryRecords,
	conversationId: ConversationId,
	namespace: string,
	value: T,
	options?: { readonly forkPolicy?: ForkStatePolicy; readonly idempotencyKey?: string },
): Promise<void> {
	validateStorageKey(namespace, "State namespace");
	options = { ...options };
	if (options.idempotencyKey !== undefined) validateStorageKey(options.idempotencyKey, "Idempotency key");
	host.checkActive();
	if (host.mustWait()) {
		const saved = cloneJson(value);
		return host.serialize(() => putState(host, conversationId, namespace, saved, options));
	}
	host.requireConversation(conversationId);
	const key = stateKey(conversationId, namespace, options.idempotencyKey);
	if (key !== undefined && host.stateIdempotency.has(key)) return;
	const detached = stage(host, () => copyJson(value, { omitUndefinedProperties: true }));
	writeState(host, conversationId, namespace, detached, options.forkPolicy, key);
}

function writeState(
	host: MemoryRecords,
	conversationId: ConversationId,
	namespace: string,
	value: JsonValue,
	policy?: ForkStatePolicy,
	key?: string,
): void {
	const map = requireStored(host.states.get(conversationId), "state index");
	let list = map.get(namespace) ?? [];
	const forkPolicy = readForkPolicy(policy ?? list.at(-1)?.forkPolicy ?? "asOf");
	const seq = host.nextSequence();
	if (list.at(-1)?.seq === seq) list.pop();
	if (forkPolicy !== "asOf") list = list.filter((entry) => entry.forkPolicy === "asOf");
	list.push({ seq, value, forkPolicy });
	map.set(namespace, list);
	if (key !== undefined) host.stateIdempotency.set(key, value);
	host.changed();
}

export async function updateState<T = JsonValue>(
	host: MemoryRecords,
	conversationId: ConversationId,
	namespace: string,
	updater: (current: T | undefined) => T | undefined,
	options?: { readonly forkPolicy?: ForkStatePolicy; readonly idempotencyKey?: string },
): Promise<T | undefined> {
	validateStorageKey(namespace, "State namespace");
	options = { ...options };
	if (options.idempotencyKey !== undefined) validateStorageKey(options.idempotencyKey, "Idempotency key");
	host.checkActive();
	if (host.mustWait()) return host.serialize(() => updateState<T>(host, conversationId, namespace, updater, options));
	host.requireConversation(conversationId);

	const idKey = stateKey(conversationId, namespace, options.idempotencyKey);
	if (idKey !== undefined && host.stateIdempotency.has(idKey)) return copyStored<T>(host.stateIdempotency.get(idKey));
	const stored = host.states.get(conversationId)?.get(namespace)?.at(-1)?.value;
	const next = updatedValue(host, stored, updater);
	if (next === undefined) {
		if (idKey !== undefined) {
			host.stateIdempotency.set(idKey, stored);
			host.changed();
		}
		return copyStored<T>(stored);
	}
	writeState(host, conversationId, namespace, next, options.forkPolicy, idKey);
	return copyStored<T>(next);
}

export async function updateStateWithMemo<T = JsonValue, M = JsonValue>(
	host: MemoryRecords,
	conversationId: ConversationId,
	namespace: string,
	updater: (current: T | undefined) => T | undefined,
	memo: { readonly scopeKey: string; readonly value: M },
	options?: { readonly forkPolicy?: ForkStatePolicy },
): Promise<{ readonly value: T | undefined; readonly memo: M; readonly created: boolean }> {
	validateStorageKey(namespace, "State namespace");
	const { scopeKey } = memo;
	validateStorageKey(scopeKey, "Memo scope key");
	host.checkActive();
	const value = cloneJson(memo.value);
	options = { ...options };
	if (host.mustWait()) {
		return host.serialize(() =>
			updateStateWithMemo<T, M>(host, conversationId, namespace, updater, { scopeKey, value }, options),
		);
	}
	host.requireConversation(conversationId);
	const stored = host.states.get(conversationId)?.get(namespace)?.at(-1)?.value;
	if (host.memos.has(scopeKey)) {
		return { value: copyStored<T>(stored), memo: cloneJson(host.memos.get(scopeKey)) as M, created: false };
	}
	const next = updatedValue(host, stored, updater);
	if (next !== undefined) writeState(host, conversationId, namespace, next, options.forkPolicy);
	host.memos.set(scopeKey, copyJson(value));
	host.changed();
	return { value: copyStored<T>(next === undefined ? stored : next), memo: value, created: true };
}

export async function recordUsage(
	host: MemoryRecords,
	conversationId: ConversationId,
	bucket: "models" | "tools",
	key: string,
	usage: Usage,
	options?: { readonly idempotencyKey?: string },
): Promise<void> {
	validateStorageKey(key, "Usage key");
	if (options?.idempotencyKey !== undefined) validateStorageKey(options.idempotencyKey, "Idempotency key");
	host.checkActive();
	if (host.mustWait()) {
		const saved = cloneJson(usage),
			request = { ...options };
		return host.serialize(() => recordUsage(host, conversationId, bucket, key, saved, request));
	}
	host.requireConversation(conversationId);
	const idKey =
		options?.idempotencyKey === undefined
			? undefined
			: JSON.stringify([conversationId, bucket, key, options.idempotencyKey]);
	if (idKey !== undefined && host.usageIdempotency.has(idKey)) return;
	const store = requireStored(host.usage.get(conversationId), "usage counters")[bucket];
	const charge = stage(host, () => cloneJson(usage));
	store.set(key, addUsage(store.get(key), charge));
	if (idKey !== undefined) host.usageIdempotency.add(idKey);
	host.changed();
}

export async function getUsage(host: MemoryRecords, conversationId: ConversationId): Promise<UsageState> {
	host.checkActive();
	host.requireConversation(conversationId);
	const u = requireStored(host.usage.get(conversationId), "usage counters");
	return cloneJson({ models: Object.fromEntries(u.models), tools: Object.fromEntries(u.tools) });
}

export async function getMemo<T = JsonValue>(host: MemoryRecords, scopeKey: string): Promise<T | undefined> {
	validateStorageKey(scopeKey, "Memo scope key");
	host.checkActive();
	return copyStored<T>(host.memos.get(scopeKey));
}

export async function putMemo<T = JsonValue>(
	host: MemoryRecords,
	scopeKey: string,
	value: T,
	options?: { readonly ifAbsent?: boolean },
): Promise<T> {
	validateStorageKey(scopeKey, "Memo scope key");
	host.checkActive();
	if (host.mustWait()) {
		const saved = cloneJson(value),
			request = { ...options };
		return host.serialize(() => putMemo<T>(host, scopeKey, saved, request));
	}
	if (options?.ifAbsent) {
		const existing = host.memos.get(scopeKey);
		if (existing !== undefined) return copyJson(existing) as T;
	}
	const cloned = stage(host, () => copyJson(value, { omitUndefinedProperties: true }));
	host.memos.set(scopeKey, cloned);
	host.changed();
	return copyJson(cloned) as T;
}
