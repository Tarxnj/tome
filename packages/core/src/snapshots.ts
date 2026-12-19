import { BACKGROUND_CONTEXT, type Context } from "./context/index.ts";
import { copyJson } from "./json.ts";
import { NativeWatch, type NativeWatchHandle } from "./watch.ts";

/** Position used to resume observation of a specific source. */
export type ObservationCursor = { readonly source: string; readonly revision: number };
export type ObservationPosition = { readonly cursor: ObservationCursor; readonly retainedFrom: number };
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

/** Validate a saved observation position before resuming a watch. */
export function parseObservationCursor(value: unknown): ObservationCursor {
	if (
		value === null ||
		typeof value !== "object" ||
		!("source" in value) ||
		typeof value.source !== "string" ||
		value.source.length === 0 ||
		!("revision" in value) ||
		typeof value.revision !== "number" ||
		!Number.isSafeInteger(value.revision) ||
		value.revision < 0
	)
		throw new TypeError("Observation cursor must contain a source and a non-negative safe integer revision");
	return { source: value.source, revision: value.revision };
}

export function sameObservationCursor(left: ObservationCursor, right: ObservationCursor): boolean {
	return left.source === right.source && left.revision === right.revision;
}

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

function immutable<T>(value: T): T {
	// Validate before structuredClone can erase a class prototype or preserve mutable built-ins.
	copyJson(value, { omitUndefinedProperties: true });
	const copy = structuredClone(value);
	const freeze = (item: unknown) => {
		if (item === null || typeof item !== "object" || Object.isFrozen(item)) return;
		for (const child of Object.values(item)) freeze(child);
		Object.freeze(item);
	};
	freeze(copy);
	return copy;
}

/** Acquires a full committed value, then folds updates while retaining a resumable cursor. */
export async function watchSnapshots<T>(
	source: SnapshotSource<T>,
	options: SnapshotWatchOptions = {},
	context: Context = BACKGROUND_CONTEXT,
): Promise<NativeWatchHandle<ObservationFrame<T>>> {
	const after = options.after === undefined ? undefined : parseObservationCursor(options.after);
	const interval = options.pollIntervalMs ?? 200;
	if (!Number.isSafeInteger(interval) || interval < 1)
		throw new RangeError("Observation poll interval must be a positive integer");
	context.abortSignal?.throwIfAborted();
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
				const position = await source.position(context);
				dirty ||= !sameObservationCursor(position.cursor, last);
			}
			while (dirty && !stopped) {
				dirty = false;
				const snapshot = await source.read(context);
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
					last = snapshot.cursor;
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
		detach =
			source.subscribe?.(() => {
				dirty = true;
				void refresh(true);
			}) ?? detach;
		const snapshot = await source.read(context);
		context.abortSignal?.throwIfAborted();
		last = snapshot.cursor;
		lastLocal = snapshot.localRevision;
		watch = new NativeWatch(
			immutable({ cursor: snapshot.cursor, continuity: continuity(snapshot, after), value: snapshot.value }),
			stop,
			() => {},
			undefined,
			true,
		);
		if (context.abortSignal) watch.observeAbort(context.abortSignal);
		void refresh(false);
		return watch;
	} catch (error) {
		stop();
		throw error;
	}
}
