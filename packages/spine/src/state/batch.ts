import type { Static, TSchema } from "typebox";
import { Check } from "typebox/value";
import { isRecord, isJsonValue } from "../json.ts";
import { parseObservationCursor } from "./cursor.ts";
import type { ObservationSnapshot } from "./index.ts";

export interface ReplicaSchema<Value extends TSchema, Change extends TSchema> {
	readonly value: Value;
	readonly change: Change;
	/** Return the next value without changing the previous one. */
	apply(previous: Static<Value>, change: Static<Change>): Static<Value>;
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

export function restoreFrame<S extends TSchema>(schema: S, data: unknown): ObservationSnapshot<Static<S>> | undefined {
	if (!isRecord(data) || !isJsonValue(data.value) || !Check(schema, data.value)) return undefined;
	try {
		return { ...position(data), value: structuredClone(data.value) };
	} catch {
		return undefined;
	}
}

export function foldBatch<Value extends TSchema, Change extends TSchema>(
	options: ReplicaSchema<Value, Change>,
	prior: ObservationSnapshot<Static<Value>> | undefined,
	batch: unknown,
): { next: ObservationSnapshot<Static<Value>>; snapshot: boolean } {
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
	return { next, snapshot: batch.kind === "snapshot" };
}
