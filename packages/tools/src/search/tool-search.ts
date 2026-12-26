import { isRecord } from "@tome/spine/json";
import { resolveSchemaRef } from "@tome/codemode/declarations";
import { defineExtension, defineTool, type ToolRegistration } from "@tome/agent";
import { Type } from "@tome/ai";
import { rankDocuments } from "./rank-tools.ts";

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

function schemaTerms(value: unknown, root: unknown, terms: string[], visited: Set<unknown>): void {
	if (!isRecord(value) || visited.has(value)) return;
	visited.add(value);
	if (typeof value.$ref === "string") {
		const target = resolveSchemaRef(value.$ref.replace(/[^/]+/g, escapeLiteralPercent), root);
		schemaTerms(target, root, terms, visited);
	}
	if (typeof value.description === "string") terms.push(value.description);
	if (isRecord(value.properties)) {
		for (const [key, child] of Object.entries(value.properties)) {
			terms.push(key);
			schemaTerms(child, root, terms, visited);
		}
	}
	schemaTerms(value.items, root, terms, visited);
	for (const key of ["items", "prefixItems", "anyOf", "oneOf", "allOf"]) {
		if (Array.isArray(value[key])) for (const child of value[key]) schemaTerms(child, root, terms, visited);
	}
}

function document(tool: ToolRegistration): { name: string; text: string } {
	const parts = [tool.description];
	schemaTerms(tool.parameters, tool.parameters, parts, new Set());
	return { name: tool.name, text: parts.filter((part) => part.trim() !== "").join(" ") };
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
			const loaded = rankDocuments(query, tools.map(document), count);
			const details: ToolSearchToolDetails = { loaded };
			if (!loaded.length)
				return {
					output: [{ type: "text", text: "No tools matched. Try another name or describe the task." }],
					details,
				};
			const byName = new Map(tools.map((tool) => [tool.name, tool.description]));
			const available = loaded.map((name) => {
				const firstLine = byName
					.get(name)
					?.trim()
					.split(/[\r\n]/, 1)[0];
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
