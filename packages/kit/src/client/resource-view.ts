import { BACKGROUND_CONTEXT, withAbortSignal } from "../context/index.ts";
import type { SnapshotSource } from "../state/index.ts";
import { sameObservationCursor, type ObservationCursor } from "../state/cursor.ts";
import { isTimerInterval, raceWithAbort } from "../platform.ts";
import { immutable } from "../json-tree.ts";
import { ListenerSet, notifyObserver } from "../state/observer.ts";

export type ResourceViewSnapshot<T> =
	| { readonly status: "loading" }
	| { readonly status: "ready"; readonly value: T }
	| { readonly status: "unavailable" };

export interface ResourceView<T> {
	readonly getSnapshot: () => ResourceViewSnapshot<T>;
	readonly subscribe: (listener: () => void) => () => void;
	/** Invalidate after a local change. Mounted readers wait for the next settled view. */
	refresh(): Promise<void>;
}

export interface ResourceViewOptions {
	readonly pollIntervalMs?: number;
	/** Forward server events and reconnections. Return a function to stop listening. */
	subscribe?(invalidate: () => void): () => void;
	onListenerError?(error: unknown): void;
}

function session<T>(
	read: (previous: ResourceViewSnapshot<T>, signal: AbortSignal) => Promise<T>,
	options: ResourceViewOptions,
	interval: number | undefined,
	publish: (snapshot: ResourceViewSnapshot<T>) => void,
) {
	let snapshot: ResourceViewSnapshot<T> = Object.freeze({ status: "loading" });
	const controller = new AbortController();
	const { signal } = controller;
	let dirty = false;
	let pending: Promise<void> | undefined;
	let timer: ReturnType<typeof setTimeout> | undefined;
	async function refresh() {
		if (signal.aborted) return;
		dirty = true;
		if (pending) return pending;
		clearTimeout(timer);
		const round = Promise.withResolvers<void>();
		pending = round.promise;
		try {
			while (dirty && !signal.aborted) {
				dirty = false;
				try {
					const value = await raceWithAbort(read(snapshot, signal), signal);
					// A confirmed unchanged read can reuse the last immutable value, even during a burst of invalidations.
					if (snapshot.status !== "ready" || snapshot.value !== value)
						snapshot = immutable<ResourceViewSnapshot<T>>({ status: "ready", value });
				} catch {
					snapshot = Object.freeze({ status: "unavailable" });
				}
				if (!signal.aborted && (!dirty || snapshot.status === "unavailable")) publish(snapshot);
			}
		} finally {
			pending = undefined;
			round.resolve();
			if (!signal.aborted && interval !== undefined) timer = setTimeout(refresh, interval);
		}
	}
	let started = false;
	const stop = options.subscribe?.(() => {
		if (started) void refresh();
	});
	started = true;
	void refresh();
	return {
		refresh,
		close() {
			controller.abort();
			clearTimeout(timer);
			stop?.();
		},
	};
}

/** Share one authorized view while mounted. On read failure, remove the previous data and allow refresh. */
export function createResourceView<T>(read: () => Promise<T>, options: ResourceViewOptions = {}): ResourceView<T> {
	return createRefreshingView(() => read(), options);
}

export function createRefreshingView<T>(
	read: (previous: ResourceViewSnapshot<T>, signal: AbortSignal) => Promise<T>,
	options: ResourceViewOptions,
): ResourceView<T> {
	const ms = options.pollIntervalMs;
	if (ms !== undefined && !isTimerInterval(ms)) throw new RangeError("Invalid polling interval.");
	const initial = Object.freeze({ status: "loading" });
	let current: ResourceViewSnapshot<T> = initial;
	const listeners = new ListenerSet();
	let active: ReturnType<typeof session<T>> | undefined;
	function publish(snapshot: ResourceViewSnapshot<T>) {
		if (current === snapshot) return;
		current = snapshot;
		for (const listener of listeners.snapshot()) notifyObserver(listener, options.onListenerError);
	}
	return {
		getSnapshot: () => current,
		subscribe(listener) {
			const unsubscribe = listeners.subscribe(
				() => listener(),
				() => {
					const stopped = active;
					current = initial;
					active = undefined;
					stopped?.close();
				},
			);
			if (listeners.size === 1) {
				try {
					active = session(read, options, ms, publish);
				} catch (error) {
					listeners.clear();
					throw error;
				}
			}
			return unsubscribe;
		},
		refresh: async () => active?.refresh(),
	};
}

/** Share a committed snapshot. Poll only the cursor until a write, invalidation or explicit refresh. */
export function createSnapshotView<T>(source: SnapshotSource<T>, options: ResourceViewOptions = {}): ResourceView<T> {
	let cursor: ObservationCursor | undefined;
	let version = 0;
	let readVersion = -1;
	const view = createRefreshingView<T>(
		async (previous, signal) => {
			const context = withAbortSignal(signal, BACKGROUND_CONTEXT);
			const started = version;
			if (
				source.position &&
				cursor &&
				previous.status === "ready" &&
				readVersion === started &&
				options.pollIntervalMs === undefined
			) {
				const position = await source.position(context);
				signal.throwIfAborted();
				if (sameObservationCursor(cursor, position.cursor)) return previous.value;
			}
			const snapshot = await source.read(context);
			signal.throwIfAborted();
			cursor = snapshot.cursor;
			readVersion = started;
			return snapshot.value;
		},
		{
			...(source.position ? { pollIntervalMs: 200 } : {}),
			...options,
			subscribe(invalidate) {
				const refresh = () => {
					version++;
					invalidate();
				};
				const detach = source.subscribe?.(refresh);
				try {
					const extra = options.subscribe?.(refresh);
					return () => {
						version++;
						cursor = undefined;
						try {
							detach?.();
						} finally {
							extra?.();
						}
					};
				} catch (error) {
					detach?.();
					throw error;
				}
			},
		},
	);
	return {
		...view,
		refresh() {
			version++;
			return view.refresh();
		},
	};
}
