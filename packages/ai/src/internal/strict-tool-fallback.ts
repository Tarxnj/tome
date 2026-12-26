import { isStrictToolLimitErrorMessage } from "../api/shared/strict-tool-limits.ts";

export function strictToolFallback(message: string, preferredNames: ReadonlySet<string>) {
	if (!preferredNames.size) return undefined;
	const name = /\btools\.([\w.-]+)\.input_schema:/.exec(message)?.[1];
	if (name && message.includes("not a JSON Schema keyword"))
		return preferredNames.has(name) ? "unsupported_tool_keyword" : undefined;
	return isStrictToolLimitErrorMessage(message) ? "strict_tool_limits_exceeded" : undefined;
}
