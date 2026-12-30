import { isRecord } from "@tome/kit/json";
import { resolveSchemaRef } from "@tome/codemode/declarations";
import { defineExtension, defineTool, type ToolRegistration } from "@tome/agent";
import { Type } from "@tome/ai";
import { rankedDocuments } from "./rank-tools.ts";

export const TOOL_SEARCH_TOOL_NAME = "tool_search";
export const DEFAULT_TOOL_SEARCH_LIMIT = 8;
export type ToolSearchToolDetails = { loaded: string[] };

const parameters = Type.Object({
	query: Type.String({ description: "Tool name, task or parameter to look up." }),
	limit: Type.Optional(
		Type.Number({ description: `Number of matches to load, up to ${DEFAULT_TOOL_SEARCH_LIMIT} by default.` }),
	),
});
const description =
	"Find tools you can use, including tools from connected MCP apps. Search for a name, a task or an input field. Matching tools become available on your next request. Search alone never runs a tool.";

function escapeLiteralPercent(segment: string): string {
	try {
		decodeURIComponent(segment);
		return segment;
	} catch {
		return segment.replaceAll("%", "%25");
	}
}

function document(tool: ToolRegistration) {
	const parts = [tool.description];
	const pending: unknown[] = [tool.parameters];
	const visited = new Set<object>();
	while (pending.length) {
		const value = pending.pop();
		if (!isRecord(value) || visited.has(value)) continue;
		visited.add(value);
		if (typeof value.$ref === "string") {
			pending.push(resolveSchemaRef(value.$ref.replace(/[^/]+/g, escapeLiteralPercent), tool.parameters));
		}
		if (typeof value.description === "string") parts.push(value.description);
		if (isRecord(value.properties)) {
			for (const [key, child] of Object.entries(value.properties)) {
				parts.push(key);
				pending.push(child);
			}
		}
		if (isRecord(value.additionalProperties)) pending.push(value.additionalProperties);
		if (isRecord(value.patternProperties))
			for (const child of Object.values(value.patternProperties)) pending.push(child);
		for (const key of ["items", "prefixItems", "anyOf", "oneOf", "allOf"]) {
			const child = value[key];
			if (Array.isArray(child)) for (const item of child) pending.push(item);
			else if (key === "items" && child !== undefined) pending.push(child);
		}
	}
	return {
		name: tool.name,
		description: tool.description,
		text: parts.filter((part) => part.trim() !== "").join(" "),
	};
}

export function createToolSearchTool() {
	return defineTool({
		name: TOOL_SEARCH_TOOL_NAME,
		description,
		parameters,
		callers: ["model"],
		replay: "safe",
		async execute({ query, limit }, api, context) {
			if (query.trim() === "") throw new Error("Enter a tool name or a task to search for.");
			const count = limit ?? DEFAULT_TOOL_SEARCH_LIMIT;
			if (!Number.isInteger(count) || count <= 0)
				throw new Error("Choose a whole number of results greater than zero.");
			const tools = (await api.agent(context)).deferred;
			const matches = rankedDocuments(query, tools.map(document), count);
			const loaded = matches.map(({ name }) => name);
			const details: ToolSearchToolDetails = { loaded };
			if (!loaded.length)
				return {
					output: [{ type: "text", text: "No tools matched. Try another name or describe the task." }],
					details,
				};
			const available = matches.map(({ name, description }) => {
				const firstLine = description.trim().split(/[\r\n]/, 1)[0];
				return firstLine ? `- ${name} — ${firstLine}` : `- ${name}`;
			});
			const text = ["Available on your next request", ...available].join("\n");
			return {
				output: [{ type: "text", text }],
				details,
				control: { addTools: loaded },
			};
		},
	});
}

export function createToolSearchExtension() {
	return defineExtension({ name: "tool-search", tools: [createToolSearchTool()] });
}
