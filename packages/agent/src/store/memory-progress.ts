import { captureSignalTargets, validateProgressAddress, validateSignalAddress } from "./record-validation.ts";
import { snapshotProgress } from "./history-validation.ts";
import { compareRecordKeys } from "@tome/core/engine";
import type { SignalBufferOutcome } from "./conversation-store.ts";
import { copyJson, type JsonValue } from "@tome/spine/json";
import type { ConversationId } from "../conversations/record-ids.ts";
import type { StreamProgressPayload, StreamProgressRecord } from "../conversations/conversation-records.ts";
import type { MemoryRecords } from "./memory-records.ts";

export async function saveSignal(
	host: MemoryRecords,
	runId: string,
	signal: string,
	key: string,
	payload: JsonValue,
): Promise<"delivered" | "duplicate"> {
	host.checkActive();
	validateSignalAddress(runId, signal, key);
	if (host.mustWait()) {
		const value = copyJson(payload);
		return host.serialize(() => saveSignal(host, runId, signal, key, value));
	}
	const compound = JSON.stringify([runId, signal, key]);
	if (host.signals.has(compound)) return "duplicate";
	host.signals.set(compound, { payload: copyJson(payload), consumed: false });
	host.changed();
	return "delivered";
}

export async function consumeSignal<T extends JsonValue = JsonValue>(
	host: MemoryRecords,
	runId: string,
	targets: readonly { readonly signal: string; readonly key: string }[],
	options?: { readonly consumerKey?: string },
): Promise<SignalBufferOutcome<T>> {
	host.checkActive();
	const consumerKey = options?.consumerKey;
	const subscriptions = captureSignalTargets(runId, targets, consumerKey);
	if (host.mustWait()) {
		const request = consumerKey === undefined ? undefined : { consumerKey };
		return host.serialize(() => consumeSignal<T>(host, runId, subscriptions, request));
	}
	if (consumerKey !== undefined) {
		for (const sub of subscriptions) {
			const compound = JSON.stringify([runId, sub.signal, sub.key]);
			const found = host.signals.get(compound);
			if (found?.consumed && found.consumedBy === consumerKey) {
				return { kind: "signal", signal: sub.signal, key: sub.key, value: copyJson(found.payload) as T };
			}
		}
	}
	for (const sub of subscriptions) {
		const compound = JSON.stringify([runId, sub.signal, sub.key]);
		const found = host.signals.get(compound);
		if (found && !found.consumed) {
			found.consumed = true;
			if (consumerKey !== undefined) found.consumedBy = consumerKey;
			host.changed();
			return { kind: "signal", signal: sub.signal, key: sub.key, value: copyJson(found.payload) as T };
		}
	}
	return undefined;
}

export async function putProgress(
	host: MemoryRecords,
	conversationId: ConversationId,
	runId: string,
	key: string,
	payload: StreamProgressPayload,
	options?: { readonly now?: number },
): Promise<void> {
	host.checkActive();
	const record = snapshotProgress(conversationId, runId, key, payload, options?.now);
	const save = async () => {
		host.progress.set(JSON.stringify([conversationId, runId, key]), record);
		host.changed();
	};
	return host.mustWait() ? host.serialize(save) : save();
}

export async function getProgress(
	host: MemoryRecords,
	conversationId: ConversationId,
	runId: string,
	key: string,
): Promise<StreamProgressRecord | undefined> {
	host.checkActive();
	validateProgressAddress(runId, key);
	const found = host.progress.get(JSON.stringify([conversationId, runId, key]));
	return found ? structuredClone(found) : undefined;
}

export async function listProgress(
	host: MemoryRecords,
	conversationId: ConversationId,
	options?: { readonly runId?: string },
): Promise<readonly StreamProgressRecord[]> {
	host.checkActive();
	if (options?.runId !== undefined) validateProgressAddress(options.runId);
	const items: StreamProgressRecord[] = [];
	for (const record of host.progress.values()) {
		if (record.conversationId !== conversationId) continue;
		if (options?.runId !== undefined && record.runId !== options.runId) continue;
		items.push(structuredClone(record));
	}
	items.sort(
		(a, b) => a.updatedAt - b.updatedAt || compareRecordKeys(a.key, b.key) || compareRecordKeys(a.runId, b.runId),
	);
	return items;
}

export async function deleteProgress(
	host: MemoryRecords,
	conversationId: ConversationId,
	runId: string,
	key?: string,
): Promise<void> {
	host.checkActive();
	validateProgressAddress(runId, key);
	if (host.mustWait()) return host.serialize(() => deleteProgress(host, conversationId, runId, key));
	let deleted = false;
	if (key !== undefined) {
		deleted = host.progress.delete(JSON.stringify([conversationId, runId, key]));
	} else {
		for (const [compound, record] of host.progress) {
			if (record.conversationId === conversationId && record.runId === runId) {
				host.progress.delete(compound);
				deleted = true;
			}
		}
	}
	if (deleted) host.changed();
}
