import type { Context } from "../context/index.ts";
import type { NativeWatchCall, WatchEnd } from "./watch.ts";

export interface NativeObserver<T> {
	advance(call: NativeWatchCall<T>, context: Context): void;
	end(end: WatchEnd): void;
}
export type NativeObservation<T> = { readonly value: T; detach(): void };

export { notifyObserver } from "@tome/telemetry/observer";

/** Start cleanup immediately. Repeated calls, even from a shutdown listener, share its result. */
export function closeOnce<Args extends unknown[]>(
	cleanup: (...args: Args) => void | Promise<void>,
): (...args: Args) => Promise<void> {
	let result: Promise<void> | undefined;
	return (...args) => {
		if (result) return result;
		const { promise, resolve, reject } = Promise.withResolvers<void>();
		result = promise;
		try {
			resolve(cleanup(...args));
		} catch (error) {
			reject(error);
		}
		return promise;
	};
}

/** Run cleanup at most once and drop its captures, even if a caller retains the handle. */
export function detachOnce(cleanup: () => void): () => boolean {
	let pending: (() => void) | undefined = cleanup;
	return () => {
		const run = pending;
		if (!run) return false;
		pending = undefined;
		run();
		return true;
	};
}

type Listener<Args extends unknown[]> = (...args: Args) => void;

function delivery<Args extends unknown[]>(listener: Listener<Args>) {
	let active: Listener<Args> | undefined = listener;
	return {
		invoke: (...args: Args) => active?.(...args),
		cancel: () => {
			active = undefined;
		},
	};
}

/** One registration per callback. An old snapshot skips callbacks detached before delivery. */
export class ListenerSet<Args extends unknown[] = []> {
	readonly #entries = new Map<Listener<Args>, { invoke: Listener<Args>; detach: () => boolean }>();
	#snapshot: readonly Listener<Args>[] | undefined;

	get size(): number {
		return this.#entries.size;
	}

	/** Repeated subscriptions share the original handle. Its onEmpty runs if it removes the last listener. */
	subscribe(listener: Listener<Args>, onEmpty?: () => void): () => boolean {
		const current = this.#entries.get(listener);
		if (current) return current.detach;
		const { invoke, cancel } = delivery(listener);
		const detach = detachOnce(() => {
			cancel();
			this.#entries.delete(listener);
			this.#snapshot = undefined;
			if (!this.#entries.size) onEmpty?.();
		});
		this.#entries.set(listener, { invoke, detach });
		this.#snapshot = undefined;
		return detach;
	}

	/** Stable until a subscription changes. Callers own delivery order and error handling. */
	snapshot(): readonly Listener<Args>[] {
		this.#snapshot ??= Object.freeze(Array.from(this.#entries.values(), (entry) => entry.invoke));
		return this.#snapshot;
	}

	clear(): void {
		for (const entry of Array.from(this.#entries.values())) entry.detach();
	}
}
