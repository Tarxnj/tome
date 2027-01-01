import { jsonEqual } from "../json.ts";
import { immutable } from "../json-tree.ts";
import { ListenerSet, notifyObserver } from "./observer.ts";

export interface ReadableState<T> {
	getSnapshot(): T;
	/** A live calculation can report a failure and keep following its inputs. */
	subscribe(listener: () => void, onError?: (error: unknown) => void): () => void;
}
function publish<Args extends unknown[]>(listeners: ListenerSet<Args>, ...args: Args) {
	for (const listener of listeners.snapshot()) notifyObserver(() => listener(...args));
}

/** An immutable JSON snapshot. Compare by value unless the writer publishes immutable inputs by identity. */
export function memoryState<T>(
	initial: T,
	options?: { compare: "identity" | "value" },
): ReadableState<T> & { set(value: T): void } {
	let current = immutable(initial);
	const identity = options?.compare === "identity";
	let source = identity ? initial : undefined;
	const listeners = new ListenerSet();
	return {
		getSnapshot: () => current,
		subscribe: (listener) => listeners.subscribe(() => listener()),
		set(value) {
			if (identity && (Object.is(value, source) || Object.is(value, current))) return;
			const next = immutable(value);
			if (identity) source = value;
			else if (jsonEqual(current, next)) return;
			current = next;
			publish(listeners);
		},
	};
}

type ReadState = <Value>(source: ReadableState<Value>) => Value;
// Share one check of each projection within a read, even when several paths reach it.
const evaluate = Symbol();
type Result<T> = { value: T } | { error: unknown };
type Getter<T> = (() => T) & { [evaluate]?(pass: object): Result<T> };

function sample<T>(input: ReadableState<T>, pass: object): Result<T> {
	const getter: Getter<T> = input.getSnapshot;
	if (getter[evaluate]) return getter[evaluate](pass);
	try {
		return { value: getter.call(input) };
	} catch (error) {
		return { error };
	}
}

function unwrap<T>(result: Result<T>): T {
	if ("error" in result) throw result.error;
	return result.value;
}

function equal(a: Result<unknown>, b: Result<unknown>) {
	return "value" in a ? "value" in b && Object.is(a.value, b.value) : "error" in b && Object.is(a.error, b.error);
}

/** Cache a synchronous, pure projection. Only subscribe to sources used by its current branch. */
export function derived<T>(compute: (read: ReadState) => T): ReadableState<T> {
	const listeners = new ListenerSet<[Result<T>]>();
	const watching = new Map<ReadableState<unknown>, () => void>();
	const dependencies = new Map<ReadableState<unknown>, Result<unknown>>();
	let cache: (Result<T> & { pass: object }) | undefined;
	let computing = false;
	// A reader may refresh the cache before the dependency delivers its notification.
	let delivered: Result<T> | undefined;
	let syncing = false;
	let resync = false;
	function changed() {
		const next = current();
		if (delivered && (equal(delivered, next) || ("error" in delivered && "error" in next))) return;
		delivered = next;
		publish(listeners, next);
	}
	function sync() {
		if (syncing) {
			resync = true;
			return;
		}
		syncing = true;
		try {
			do {
				resync = false;
				if (!listeners.size) delivered = undefined;
				else delivered ??= cache;
				for (const [source, stop] of watching)
					if (!dependencies.has(source) || !listeners.size) {
						watching.delete(source);
						stop();
					}
				if (listeners.size)
					for (const source of dependencies.keys()) {
						if (resync) break;
						if (!watching.has(source)) watching.set(source, source.subscribe(changed, changed));
					}
			} while (resync);
		} finally {
			syncing = false;
		}
	}
	function unchanged(pass: object) {
		for (const [source, last] of dependencies) {
			if (!equal(last, sample(source, pass))) return false;
		}
		return true;
	}
	function current(pass: object = {}): Result<T> {
		if (computing) throw new TypeError("Circular state dependency.");
		computing = true;
		try {
			const retry = dependencies.size === 0 && cache && "error" in cache;
			if (cache && !retry && (cache.pass === pass || unchanged(pass))) {
				cache.pass = pass;
				return cache;
			}
			dependencies.clear();
			const value = compute(<Value>(source: ReadableState<Value>) => {
				const input = sample(source, pass);
				dependencies.set(source, input);
				return unwrap(input);
			});
			cache = { value, pass };
		} catch (error) {
			cache = { error, pass };
		} finally {
			computing = false;
		}
		// Even a failed projection can read new inputs that will let it recover.
		sync();
		return cache;
	}
	return {
		getSnapshot: Object.assign(() => unwrap(current()), { [evaluate]: current }),
		subscribe(listener, onError) {
			const remove = listeners.subscribe(
				(result) => ("value" in result ? listener() : onError?.(result.error)),
				sync,
			);
			try {
				const initial = current();
				if ("error" in initial) {
					if (!onError) throw initial.error;
					notifyObserver(() => onError(initial.error));
				}
				sync();
				return remove;
			} catch (error) {
				remove();
				throw error;
			}
		},
	};
}
