import type { EngineJsonValue, SendSignalOptions, SignalSubscription, SignalWake } from "@tome/core/engine";
import { copyJson } from "@tome/spine/json";

type StoredSignal = { readonly value: EngineJsonValue; readonly receivedAt: number; consumed: boolean };
type SignalWait = { readonly subscriptions: readonly SignalSubscription[]; readonly deadline: number | undefined };

function keyOf(signal: string, key: string): string {
	return JSON.stringify([signal, key]);
}

/** Signals are one-shot. Timely buffered answers can be consumed even after the worker's clock passes the deadline. */
export class WorkflowSignals {
	readonly #values = new Map<string, StoredSignal>();
	readonly #waits = new Map<string, SignalWait>();

	deliver(options: SendSignalOptions, now: number): "delivered" | "duplicate" | "closed" {
		const key = keyOf(options.signal, options.key);
		if (this.#values.has(key)) return "duplicate";
		let expired = false;
		for (const wait of this.#waits.values()) {
			if (!wait.subscriptions.some((s) => s.signal === options.signal && s.key === options.key)) continue;
			expired = wait.deadline !== undefined && now >= wait.deadline;
			if (!expired) break;
		}
		if (expired) return "closed";
		this.#values.set(key, {
			value: copyJson(options.payload, { omitUndefinedProperties: true }),
			receivedAt: now,
			consumed: false,
		});
		return "delivered";
	}

	read<T extends EngineJsonValue>(
		step: string,
		subscriptions: readonly SignalSubscription[],
		deadline: number | undefined,
		now: number,
	): SignalWake<T> | undefined {
		let available = false;
		for (const sub of subscriptions) {
			const found = this.#values.get(keyOf(sub.signal, sub.key));
			if (found?.consumed) continue;
			available = true;
			if (found && (deadline === undefined || found.receivedAt < deadline)) {
				found.consumed = true;
				this.#waits.delete(step);
				// The workflow author supplies the JSON payload type accepted at this application boundary.
				return { kind: "signal", ...sub, value: copyJson(found.value, { omitUndefinedProperties: true }) as T };
			}
		}
		if (!available && deadline === undefined) {
			this.#waits.delete(step);
			throw new RangeError("All signal keys for this wait were already consumed");
		}
		this.#waits.set(step, { subscriptions, deadline });
		return deadline !== undefined && now >= deadline ? { kind: "timeout" } : undefined;
	}
}
