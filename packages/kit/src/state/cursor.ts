/** Position used to resume observation of a specific source. */
export type ObservationCursor = { readonly source: string; readonly revision: number };
export type ObservationPosition = { readonly cursor: ObservationCursor; readonly retainedFrom: number };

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
