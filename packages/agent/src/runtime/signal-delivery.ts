import type { Context } from "@tome/kit/context";
import { copyJson, jsonEqual } from "@tome/kit/json";
import type { DurableEngine, SendSignalOptions } from "@tome/core/engine";
import type { ConversationStore } from "../store/conversation-store.ts";

const deliveries = new WeakMap<ConversationStore, Map<string, Promise<void>>>();

export async function sendBufferedSignal(
	store: ConversationStore,
	{ runId, signal, key }: SendSignalOptions,
	context: Context,
	send: (buffer: NonNullable<SendSignalOptions["buffer"]>) => ReturnType<DurableEngine["sendSignal"]>,
	ensureOpen?: (context?: Context) => void,
): ReturnType<DurableEngine["sendSignal"]> {
	const receipt = `signal-delivery:${JSON.stringify([runId, signal, key])}`;
	let pending = deliveries.get(store);
	if (!pending) {
		pending = new Map();
		deliveries.set(store, pending);
	}
	const previous = pending.get(receipt);
	const done = Promise.withResolvers<void>();
	pending.set(receipt, done.promise);
	try {
		if (previous) await previous;
		ensureOpen?.(context);
		let accepted = false;
		const result = await send(async (payload) => {
			ensureOpen?.(context);
			const value = copyJson(payload);
			const admit = async (bound: ConversationStore) => {
				ensureOpen?.(context);
				if ((await bound.saveSignal(runId, signal, key, value, context)) === "duplicate") {
					return jsonEqual(await bound.getMemo(receipt, context), { value });
				}
				await bound.putMemo(receipt, { value }, undefined, context);
				return true;
			};
			accepted = await (store.transaction ? store.transaction(({ store }) => admit(store)) : admit(store));
			ensureOpen?.();
			return accepted ? "delivered" : "duplicate";
		});
		if (accepted && (result === "delivered" || result === "duplicate"))
			await store.putMemo(receipt, null, undefined, context);
		return result;
	} finally {
		if (pending.get(receipt) === done.promise) pending.delete(receipt);
		done.resolve();
	}
}
