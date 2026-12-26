import type { Context } from "@tome/spine/context";
import { cloneJson, readForkPolicy } from "../store/submission-admission.ts";
import type { ConversationStore } from "../store/conversation-store.ts";
import { type ConversationId, type EntryId, validateStorageKey } from "./record-ids.ts";
import type { ForkStatePolicy, StateDefinition } from "./conversation-records.ts";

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
