import type { JsonValue } from "@tome/spine/json";
import type { Context } from "@tome/spine/context";
import { cloneJson, readForkPolicy } from "../store/submission-admission.ts";
import type { ConversationStore } from "../store/conversation-store.ts";
import { type ConversationId, type EntryId, validateStorageKey } from "./record-ids.ts";
import type {
	Cursor,
	EntryQuery,
	EntryRecord,
	ForkStatePolicy,
	Page,
	StateDefinition,
} from "./conversation-records.ts";

/** Declare how a typed conversation value is initialized and carried into forks. */
export function defineState<T>(options: {
	readonly namespace: string;
	readonly initial: () => T;
	readonly forkPolicy?: ForkStatePolicy;
}): StateDefinition<T> {
	const namespace = options.namespace.trim();
	if (!namespace) {
		throw new Error("State namespace must be a non-empty string");
	}
	validateStorageKey(namespace, "State namespace");
	if (namespace === "tome" || namespace.startsWith("tome.") || namespace === "__proto__") {
		throw new Error(`Custom state namespace is reserved: ${namespace}`);
	}
	const forkPolicy: ForkStatePolicy = readForkPolicy(options.forkPolicy ?? "asOf");
	return Object.freeze({
		namespace,
		forkPolicy,
		initial(): T {
			return cloneJson(options.initial());
		},
	});
}

export async function readDefinedState<T>(
	store: ConversationStore,
	conversationId: ConversationId,
	state: StateDefinition<T>,
	options?: { readonly atEntryId?: EntryId },
	context?: Context,
): Promise<T> {
	const stored = await store.getState<T>(conversationId, state.namespace, options, context);
	return stored === undefined ? state.initial() : cloneJson(stored);
}

export async function writeDefinedState<T>(
	store: ConversationStore,
	conversationId: ConversationId,
	state: StateDefinition<T>,
	value: T,
	context?: Context,
): Promise<void> {
	const cloned = cloneJson(value);
	await store.putState(conversationId, state.namespace, cloned, { forkPolicy: state.forkPolicy }, context);
}

export async function updateDefinedState<T>(
	store: ConversationStore,
	conversationId: ConversationId,
	state: StateDefinition<T>,
	updater: (current: T) => T,
	context?: Context,
): Promise<T> {
	const updated = await store.updateState<T>(
		conversationId,
		state.namespace,
		(current) => {
			const input = current === undefined ? state.initial() : cloneJson(current);
			return cloneJson(updater(input));
		},
		{ forkPolicy: state.forkPolicy },
		context,
	);
	return updated === undefined ? state.initial() : cloneJson(updated);
}

/** Entry and state operations bound to the conversation that invoked a hook or tool. */
export type ConversationAccess = {
	entry(id: EntryId, context?: Context): Promise<EntryRecord | undefined>;
	entries(
		query?: Omit<EntryQuery, "conversationId">,
		limit?: number,
		cursor?: Cursor,
		context?: Context,
	): Promise<Page<EntryRecord, Cursor>>;
	getState<T = JsonValue>(namespace: string, context?: Context): Promise<T | undefined>;
	putState<T = JsonValue>(
		namespace: string,
		value: T,
		options?: { readonly forkPolicy?: ForkStatePolicy },
		context?: Context,
	): Promise<void>;
	readState<T>(state: StateDefinition<T>, context?: Context): Promise<T>;
	writeState<T>(state: StateDefinition<T>, value: T, context?: Context): Promise<void>;
	updateState<T>(state: StateDefinition<T>, updater: (current: T) => T, context?: Context): Promise<T>;
};

/** Hooks and tools share the same conversation scope. A tool also supplies its activity context. */
export function conversationAccess(
	store: ConversationStore,
	conversationId: ConversationId,
	fallback?: Context,
	ensureWritable?: () => void,
): ConversationAccess {
	return {
		entry: (id, context) => store.getEntry(conversationId, id, context ?? fallback),
		entries: (query = {}, limit = 100, cursor, context) =>
			store.scanEntries({ ...query, conversationId }, limit, cursor, context ?? fallback),
		getState: (name, context) => store.getState(conversationId, name, undefined, context ?? fallback),
		putState: async (name, value, options, context) => {
			ensureWritable?.();
			return store.putState(conversationId, name, value, options, context ?? fallback);
		},
		readState: (state, context) => readDefinedState(store, conversationId, state, undefined, context ?? fallback),
		writeState: async (state, value, context) => {
			ensureWritable?.();
			return writeDefinedState(store, conversationId, state, value, context ?? fallback);
		},
		updateState: async (state, update, context) => {
			ensureWritable?.();
			return updateDefinedState(store, conversationId, state, update, context ?? fallback);
		},
	};
}
