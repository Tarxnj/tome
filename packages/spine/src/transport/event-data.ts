import type { Static, TSchema } from "typebox";
import { Check } from "typebox/value";
import { parseJson } from "../json.ts";

export function readEventData(data: unknown): unknown {
	if (typeof data !== "string") return;
	try {
		return parseJson(data);
	} catch {
		return;
	}
}

/** Decode a JSON event at the network boundary. Ignore malformed or unknown events. */
export function decodeEvent<S extends TSchema>(schema: S, data: unknown): Static<S> | undefined {
	const value = readEventData(data);
	return value !== undefined && Check(schema, value) ? value : undefined;
}
