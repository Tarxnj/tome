import type { JsonValue } from "../message-types.ts";

/** Some providers return plain text instead of JSON in an error response. */
export function optionalJson(text: string): JsonValue | undefined {
	try {
		return JSON.parse(text);
	} catch {
		return undefined;
	}
}
