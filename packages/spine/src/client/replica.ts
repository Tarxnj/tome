import type { Static, TSchema } from "typebox";
import { Check } from "typebox/value";
import type { Context } from "../context/index.ts";
import { raceWithAbort } from "../platform.ts";
import { isJsonValue, isRecord } from "../json.ts";
import { parseObservationCursor, type ObservationCursor } from "../state/cursor.ts";
import type { ObservationSnapshot, SnapshotSource } from "../state/index.ts";

export interface ReplicaOptions<Value extends TSchema, Change extends TSchema> {
	readonly value: Value;
	readonly change: Change;
	/** One private cache per authorized projection. Atomically replace the saved frame on success. */
	readonly cache?: {
		load(): unknown;
		save(frame: ObservationSnapshot<Static<Value>>): void | Promise<void>;
	};
	read(after: ObservationCursor | undefined, context: Context): Promise<unknown>;
	/** Return a new value without changing the previous one. */
	apply(previous: Static<Value>, change: Static<Change>): Static<Value>;
	/** Invalidate on a host notification and after reconnecting. */
	subscribe(invalidate: () => void): () => void;
}

function position(data: Record<string, unknown>) {
	const cursor = parseObservationCursor(data.cursor);
	const { retainedFrom } = data;
	if (
		typeof retainedFrom !== "number" ||
		!Number.isSafeInteger(retainedFrom) ||
		retainedFrom < 0 ||
		retainedFrom > cursor.revision
	)
		throw new RangeError("Invalid retention boundary");
	return { cursor, retainedFrom };
}

function restore<S extends TSchema>(schema: S, data: unknown): ObservationSnapshot<Static<S>> | undefined {
	if (!isRecord(data) || !isJsonValue(data.value) || !Check(schema, data.value)) return undefined;
	try {
		return { ...position(data), value: structuredClone(data.value) };
	} catch {
		return undefined;
	}
}

/** Adapt one authenticated feed to a snapshot source. Publish only complete, validated batches. */
export function replicaSource<Value extends TSchema, Change extends TSchema>(
	options: ReplicaOptions<Value, Change>,
): SnapshotSource<Static<Value>> {
	let last: ObservationSnapshot<Static<Value>> | undefined;
	let reading = false;
	return {
		subscribe: (invalidate) => options.subscribe(invalidate),
		async read(context) {
			if (reading) throw new Error("Concurrent replica read");
			reading = true;
			try {
				const signal = context.abortSignal;
				signal?.throwIfAborted();
				let prior = last;
				if (!prior && options.cache) {
					const saved = await raceWithAbort(Promise.resolve(options.cache.load()), signal);
					prior = restore(options.value, saved);
				}
				signal?.throwIfAborted();
				const batch = await raceWithAbort(options.read(prior && { ...prior.cursor }, context), signal);
				signal?.throwIfAborted();
				if (!isRecord(batch)) throw new TypeError("Expected a change batch");
				const { cursor, retainedFrom } = position(batch);
				let value: unknown;
				if (batch.kind === "snapshot") value = batch.value;
				else {
					if (
						batch.kind !== "delta" ||
						!prior ||
						cursor.source !== prior.cursor.source ||
						batch.base !== prior.cursor.revision ||
						prior.cursor.revision < retainedFrom ||
						!Array.isArray(batch.changes) ||
						batch.changes.length !== cursor.revision - prior.cursor.revision
					)
						throw new Error("Changes do not follow the current snapshot");
					if (!isJsonValue(batch.changes)) throw new TypeError("Invalid change batch");
					let next = structuredClone(prior.value);
					for (const change of batch.changes) {
						if (!Check(options.change, change)) throw new TypeError("Invalid change");
						next = options.apply(next, change);
					}
					value = next;
				}
				if (!isJsonValue(value) || !Check(options.value, value)) throw new TypeError("Invalid snapshot");
				const next = structuredClone({ cursor, retainedFrom, value });
				if (options.cache && (batch.kind === "snapshot" || prior?.cursor.revision !== cursor.revision)) {
					await options.cache.save(structuredClone(next));
					signal?.throwIfAborted();
				}
				last = next;
				return structuredClone(next);
			} finally {
				reading = false;
			}
		},
	};
}
