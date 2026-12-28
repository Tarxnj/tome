import { formatThrownValue } from "./diagnostics.ts";
import { parse } from "partial-json";
import { isJsonObject } from "../internal/is-record.ts";
import type { ToolCall } from "../types.ts";
const escapes = new Set(['"', "\\", "/", "b", "f", "n", "r", "t"]);
export function repairJson(json: string): string {
	let output = "";
	let quoted = false;
	for (let cursor = 0; cursor < json.length; cursor++) {
		const char = json.charAt(cursor);
		if (char === '"') {
			quoted = !quoted;
			output += char;
			continue;
		}
		if (!quoted) {
			output += char;
			continue;
		}
		if (char === "\\") {
			const next = json[cursor + 1];
			if (next === "u" && /^[0-9a-f]{4}$/i.test(json.slice(cursor + 2, cursor + 6))) {
				output += json.slice(cursor, cursor + 6);
				cursor += 5;
			} else if (next !== undefined && escapes.has(next)) {
				output += char + next;
				cursor++;
			} else output += "\\\\";
		} else {
			output += char.charCodeAt(0) < 32 ? JSON.stringify(char).slice(1, -1) : char;
		}
	}
	return output;
}
function decode(json: string, parseValue: (input: string) => unknown): unknown {
	try {
		return parseValue(json);
	} catch (error) {
		const fixed = repairJson(json);
		if (fixed === json) throw error;
		return parseValue(fixed);
	}
}
export function parseJsonWithRepair<T = unknown>(json: string): T {
	return decode(json, JSON.parse) as T;
}
export function parseToolCallArguments(json: string | undefined): Pick<ToolCall, "arguments" | "argumentsError"> {
	if (!json?.trim()) return { arguments: {} };
	try {
		const value = parseJsonWithRepair(json);
		if (!isJsonObject(value)) throw new Error("Tool arguments must be a JSON object");
		return { arguments: value };
	} catch (error) {
		return {
			arguments: {},
			argumentsError: `${formatThrownValue(error)}\n\nReceived arguments:\n${json}`,
		};
	}
}
function preview(json: string | undefined): unknown {
	if (!json?.trim()) return {};
	try {
		return parseJsonWithRepair(json);
	} catch {
		try {
			return decode(json, parse) ?? {};
		} catch {
			return {};
		}
	}
}
export function parseStreamingJson<T = unknown>(json: string | undefined): T {
	return preview(json) as T;
}
