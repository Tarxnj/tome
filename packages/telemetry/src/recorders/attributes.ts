import type { SpanAttributes } from "../index.ts";

export function attributes(source?: SpanAttributes): SpanAttributes {
	return Object.fromEntries(
		Object.entries(source ?? {}).flatMap(([name, value]) =>
			value === undefined ? [] : [[name, Array.isArray(value) ? [...value] : value]],
		),
	);
}
