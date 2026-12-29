import type { Static, TSchema } from "typebox";
import type { Context } from "../context/index.ts";
import { cloneJson } from "../json.ts";
import { raceWithAbort } from "../platform.ts";
import { foldBatch, restoreFrame, type ReplicaSchema } from "../state/batch.ts";
import type { ObservationCursor } from "../state/cursor.ts";
import type { ObservationSnapshot, SnapshotSource } from "../state/index.ts";

export interface ReplicaOptions<Value extends TSchema, Change extends TSchema> extends ReplicaSchema<Value, Change> {
	/** One private cache per authorized projection. Atomically replace the saved frame on success. */
	readonly cache?: {
		load(): unknown;
		save(frame: ObservationSnapshot<Static<Value>>): void | Promise<void>;
	};
	read(after: ObservationCursor | undefined, context: Context): Promise<unknown>;
	/** Invalidate on a host notification and after reconnecting. */
	subscribe(invalidate: () => void): () => void;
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
					prior = restoreFrame(options.value, saved);
				}
				signal?.throwIfAborted();
				const batch = await raceWithAbort(options.read(prior && { ...prior.cursor }, context), signal);
				signal?.throwIfAborted();
				const { next, snapshot } = foldBatch(options, prior, batch);
				if (options.cache && (snapshot || prior?.cursor.revision !== next.cursor.revision)) {
					await options.cache.save(cloneJson(next));
					signal?.throwIfAborted();
				}
				last = next;
				return cloneJson(next);
			} finally {
				reading = false;
			}
		},
	};
}
