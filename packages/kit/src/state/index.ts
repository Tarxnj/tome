import { isTimerInterval, raceWithAbort } from "../platform.ts";
import { BACKGROUND_CONTEXT, withCancel, type Context } from "../context/index.ts";
import { ListenerSet, notifyObserver } from "./observer.ts";
import { immutable } from "../json-tree.ts";
import { NativeWatch, type NativeWatchHandle, type WatchEnd } from "./watch.ts";
import {
	parseObservationCursor,
	sameObservationCursor,
	type ObservationCursor,
	type ObservationPosition,
} from "./cursor.ts";
export { parseObservationCursor, sameObservationCursor, type ObservationCursor, type ObservationPosition };

export type ObservationSnapshot<T> = ObservationPosition & { readonly value: T; readonly localRevision?: number };
/** Observed data and the position associated with that update. */
export type ObservationFrame<T> = {
	readonly cursor: ObservationCursor;
	readonly continuity: "initial" | "continuous" | "reset";
	readonly value: T;
};
export type SnapshotSource<T> = {
	/** Values contain only plain JSON records/arrays and primitives; absent fields may be undefined. */
	read(context: Context): Promise<ObservationSnapshot<T>>;
	subscribe?(listener: () => void): () => void;
	/** Omit for sources whose local notification is authoritative (for example memory). */
	position?(context: Context): Promise<ObservationPosition>;
};
/** Resume after a known cursor or set a polling interval. */
export type SnapshotWatchOptions = { readonly after?: ObservationCursor; readonly pollIntervalMs?: number };

function continuity(
	position: ObservationPosition,
	after: ObservationCursor | undefined,
): ObservationFrame<never>["continuity"] {
	if (after === undefined) return "initial";
	return after.source === position.cursor.source &&
		after.revision >= position.retainedFrom &&
		after.revision <= position.cursor.revision
		? "continuous"
		: "reset";
}

/** Acquires a full committed value, then folds updates while retaining a resumable cursor. */
export async function watchSnapshots<T>(
	source: SnapshotSource<T>,
	options: SnapshotWatchOptions = {},
	context: Context = BACKGROUND_CONTEXT,
): Promise<NativeWatchHandle<ObservationFrame<T>>> {
	const after = options.after === undefined ? undefined : parseObservationCursor(options.after);
	const interval = options.pollIntervalMs ?? 200;
	if (!isTimerInterval(interval))
		throw new RangeError("Observation poll interval must be a positive integer within the host timer range");
	context.abortSignal?.throwIfAborted();
	const reads = withCancel(context);
	let stopped = false;
	let dirty = false;
	let reading = false;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let detach = () => {};
	let watch: NativeWatch<ObservationFrame<T>> | undefined;
	let last: ObservationCursor | undefined;
	let lastLocal: number | undefined;
	const stop = () => {
		stopped = true;
		reads.cancel();
		if (timer !== undefined) clearTimeout(timer);
		timer = undefined;
		detach();
	};
	const schedule = () => {
		if (stopped || timer !== undefined || source.position === undefined) return;
		timer = setTimeout(() => {
			timer = undefined;
			void refresh(false);
		}, interval);
		if (typeof timer === "object" && "unref" in timer) timer.unref();
	};
	const refresh = async (force: boolean) => {
		if (stopped) return;
		dirty ||= force;
		if (reading || watch === undefined) return;
		reading = true;
		try {
			if (!dirty && source.position !== undefined && last !== undefined) {
				const position = await source.position(reads.context);
				dirty ||= !sameObservationCursor(position.cursor, last);
			}
			while (dirty && !stopped) {
				dirty = false;
				const snapshot = await source.read(reads.context);
				if (stopped) break;
				if (
					last === undefined ||
					!sameObservationCursor(snapshot.cursor, last) ||
					lastLocal !== snapshot.localRevision
				) {
					const frame = immutable({
						cursor: snapshot.cursor,
						continuity: continuity(snapshot, watch.value.cursor),
						value: snapshot.value,
					});
					last = frame.cursor;
					lastLocal = snapshot.localRevision;
					watch.advance(frame, context);
				}
			}
		} catch (error) {
			if (!stopped) watch.end({ kind: "failed", error });
		} finally {
			reading = false;
			schedule();
		}
	};
	try {
		detach = source.subscribe?.(() => void refresh(true)) ?? detach;
		const snapshot = await raceWithAbort(source.read(context), context.abortSignal);
		context.abortSignal?.throwIfAborted();
		watch = new NativeWatch(
			immutable({ cursor: snapshot.cursor, continuity: continuity(snapshot, after), value: snapshot.value }),
			stop,
			() => {},
			undefined,
			true,
		);
		last = watch.value.cursor;
		lastLocal = snapshot.localRevision;
		if (context.abortSignal) watch.observeAbort(context.abortSignal);
		void refresh(false);
		return watch;
	} catch (error) {
		stop();
		throw error;
	}
}

/** A single subscription to the source shared by any number of renderers. */
export interface ReactiveState<T> {
	readonly getSnapshot: () => ObservationFrame<T>;
	readonly subscribe: (listener: () => void) => () => void;
	readonly closed: Promise<WatchEnd>;
	close(): Promise<WatchEnd>;
}

/** Read the initial frame before mounting. Pass subscribe and getSnapshot directly to useSyncExternalStore. */
export async function openState<T>(
	source: SnapshotSource<T>,
	options: SnapshotWatchOptions & { readonly onListenerError?: (error: unknown) => void } = {},
	context: Context = BACKGROUND_CONTEXT,
): Promise<ReactiveState<T>> {
	const watch = await watchSnapshots(source, options, context);
	const listeners = new ListenerSet();
	let closed = false;
	const finished = watch.closed.then((end) => {
		closed = true;
		listeners.clear();
		return end;
	});
	watch.start(async () => {
		for (const listener of listeners.snapshot()) notifyObserver(listener, options.onListenerError);
	});
	return {
		getSnapshot: () => watch.value,
		subscribe(listener) {
			if (closed) throw new Error("State is closed");
			return listeners.subscribe(() => listener());
		},
		closed: finished,
		close() {
			closed = true;
			listeners.clear();
			void watch.stop();
			return finished;
		},
	};
}
export { memoryState, derived, type ReadableState } from "./derived.ts";
export type { ReplicaSchema } from "./batch.ts";
