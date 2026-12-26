import type { McpToolDefinition } from "./mcp-messages.ts";

const localHelpers = new Set(["list_resources", "read_resource", "get_prompt"]);

function escapeCharacter(character: string): string {
	return `_x${character.codePointAt(0)?.toString(16)}_`;
}

export async function boundedMcpName(name: string, limit: number) {
	if (name.length <= limit) return name;
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(name));
	const fingerprint = Array.from(new Uint8Array(digest, 0, 8), (byte) => byte.toString(16).padStart(2, "0")).join("");
	// Escaping only emits lower-case hex after _x, leaving _xH for shortened names.
	return `${name.slice(0, limit - 19)}_xH${fingerprint}`;
}

/** Bind remote names before filtering. Names stay unique across discovery order, filters and helper tools. */
export async function mcpToolBindings(
	prefix: string,
	tools: readonly McpToolDefinition[],
	policy: "auto" | "safe" | "unsafe" = "auto",
) {
	if (prefix.length > 45) throw new Error("MCP tool prefixes may contain at most 45 characters.");
	const seen = new Set<string>();
	const names = new Set<string>();
	return Promise.all(
		tools.map(async (tool) => {
			const raw = tool.name;
			if (!raw || seen.has(raw)) throw new Error("Expected a unique, non-empty MCP tool name.");
			seen.add(raw);
			const suffix = localHelpers.has(raw)
				? raw.replace(/^./, escapeCharacter)
				: raw.replace(/_(?=x)|[^a-zA-Z0-9_-]/gu, escapeCharacter);
			const parameters =
				tool.inputSchema.type === "object" ? tool.inputSchema : { ...tool.inputSchema, type: "object" };
			const replay: "safe" | "unsafe" =
				policy === "auto" ? (tool.annotations?.readOnlyHint === true ? "safe" : "unsafe") : policy;
			const name = prefix + (await boundedMcpName(suffix, 64 - prefix.length));
			if (names.has(name)) throw new Error("Conflicting registered MCP tool names.");
			names.add(name);
			return {
				tool,
				name,
				parameters,
				replay,
				...(tool.outputSchema && { structuredOutputSchema: tool.outputSchema }),
			};
		}),
	);
}
