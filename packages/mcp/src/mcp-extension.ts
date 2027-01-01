import { isRecord } from "@tome/kit/json";
import { boundedMcpName, mcpToolBindings } from "./tool-bindings.ts";
import {
	defineExtension,
	defineTool,
	section,
	type Extension,
	type PromptSection,
	type ToolRegistration,
} from "@tome/agent";
import { Type } from "@tome/ai";
import { mcpProgressWriter } from "./progress.ts";
import { Check } from "typebox/value";
import { createMcpOutput, type McpOutputOptions, publicContent } from "./tool-output.ts";
import type { McpClient } from "./client.ts";
import { optionalCatalog } from "./catalog.ts";
import type { McpPrompt, McpResource, McpToolCallResult, McpToolDefinition } from "./mcp-messages.ts";

export type CreateMcpExtensionOptions = {
	/** Extension name in tome's Registry (defaults to `mcp:<sanitized-server-name>`). */
	readonly name?: string;
	/** Tool name prefix (defaults to `mcp__<slug>__`). Pass `""` for unprefixed tool names. */
	readonly prefix?: string;
	/** Mark MCP tools as deferred so `@tome/tools` `tool_search` discovers them on demand via BM25. */
	readonly deferred?: boolean;
	/** Restrict who may invoke the MCP tools (e.g. `["tools"]` hides them from the model while allowing code mode / nested tools). */
	readonly callers?: readonly ("model" | "tools")[];
	/** Replay policy for remote MCP tools (defaults to `"unsafe"` unless `annotations.readOnlyHint` is true). */
	readonly replay?: "safe" | "unsafe" | "auto";
	/** Set "protocol" to pass public content blocks, structured content and error status to nested callers. */
	readonly nestedResults?: "auto" | "protocol";
	/** Excerpt and attachment policy for direct and nested calls. */
	readonly output?: Omit<McpOutputOptions, "readResourceTool">;
	readonly includeTools?: readonly string[];
	readonly excludeTools?: readonly string[];
	/** Expose `list_resources` / `read_resource` tools when server advertises resources capability (default true). */
	readonly exposeResources?: boolean;
	/** Expose `get_prompt` tool when server advertises prompts capability (default true). */
	readonly exposePrompts?: boolean;
	/** Include a prompt section when server instructions or prompts are present (default true). */
	readonly includeSection?: boolean;
};

const protocolSchema = Type.Object({
	content: Type.Array(Type.Object({ type: Type.String() }, { additionalProperties: true })),
	structuredContent: Type.Optional(Type.Unknown()),
	isError: Type.Optional(Type.Boolean()),
});

function protocolOutput(tool: McpToolDefinition, result: McpToolCallResult) {
	const { structuredContent } = result;
	if (
		tool.outputSchema &&
		(structuredContent === undefined ? !result.isError : !Check(tool.outputSchema, structuredContent))
	)
		throw new Error(`MCP tool "${tool.name}" returned a value outside its output schema`);
	return { ...result, content: result.content.map(publicContent) };
}

function sanitizeSlug(raw: string): string {
	return (
		raw
			.toLowerCase()
			.replace(/[^a-z0-9_-]+/g, "_")
			.replace(/^_+|_+$/g, "") || "server"
	);
}

export async function createMcpExtension(
	client: McpClient,
	options: CreateMcpExtensionOptions = {},
): Promise<{
	readonly extension: Extension<ToolRegistration>;
	readonly tools: readonly McpToolDefinition[];
	readonly resources: readonly McpResource[];
	readonly prompts: readonly McpPrompt[];
}> {
	const serverName = client.serverInfo?.name || "mcp";
	const rawSlugSource = options.name?.startsWith("mcp:") ? options.name.slice(4) : (options.name ?? serverName);
	const slug = sanitizeSlug(rawSlugSource);
	const extensionName = options.name ?? `mcp:${slug}`;
	const prefix = options.prefix ?? `mcp__${await boundedMcpName(slug, 38)}__`;
	const includeSet = options.includeTools ? new Set(options.includeTools) : undefined;
	const excludeSet = options.excludeTools ? new Set(options.excludeTools) : undefined;

	const caps = client.capabilities ?? {};
	const resources = options.exposeResources !== false && caps.resources !== undefined;
	const deliver = createMcpOutput({
		...options.output,
		...(resources && { readResourceTool: `${prefix}read_resource` }),
	});
	const present = async (
		name: string,
		content: McpToolCallResult["content"],
		api: { signal: AbortSignal; callId: string },
	) => (await deliver({ name, inputSchema: {} }, { content }, api)).output;
	const discoveredTools =
		caps.tools !== undefined || Object.keys(caps).length === 0 ? await client.listTools().catch(optionalCatalog) : [];
	const discoveredResources = resources ? await client.listResources().catch(optionalCatalog) : [];
	const discoveredPrompts =
		options.exposePrompts !== false && caps.prompts !== undefined
			? await client.listPrompts().catch(optionalCatalog)
			: [];

	const visibility = {
		...(options.deferred ? { deferred: true as const } : {}),
		...(options.callers ? { callers: options.callers } : {}),
	};
	const protocol = options.nestedResults === "protocol";
	const registrations: ToolRegistration[] = [];
	for (const { tool: remoteTool, ...binding } of await mcpToolBindings(prefix, discoveredTools, options.replay)) {
		if (includeSet && !includeSet.has(remoteTool.name)) continue;
		if (excludeSet?.has(remoteTool.name)) continue;
		registrations.push(
			defineTool({
				...binding,
				...(protocol && { structuredOutputSchema: protocolSchema }),
				description: remoteTool.description || `Call MCP tool "${remoteTool.name}" on ${serverName}`,
				...visibility,
				async execute(args, api) {
					if (!isRecord(args)) throw new TypeError("MCP tool arguments must be an object.");
					const result = await client.callTool(remoteTool.name, args, {
						signal: api.signal,
						onProgress: mcpProgressWriter(api.output),
					});
					const structured = protocol ? protocolOutput(remoteTool, result) : undefined;
					return {
						...(await deliver(remoteTool, result, api)),
						...(structured && { structuredOutput: structured }),
						details: { server: serverName, mcpTool: remoteTool.name },
					};
				},
			}),
		);
	}

	if (resources) {
		registrations.push(
			defineTool({
				name: `${prefix}list_resources`,
				description: `List readable MCP resources and URI templates exposed by ${serverName}.`,
				parameters: Type.Object({}),
				replay: "safe",
				...visibility,
				async execute(_args, api) {
					const { resources, resourceTemplates } = await client.listResourceCatalog({ signal: api.signal });
					const lines = [...resources, ...resourceTemplates].map((entry) => {
						const address = "uri" in entry ? entry.uri : `template ${entry.uriTemplate}`;
						return `- ${address} (${entry.name})${entry.description ? `: ${entry.description}` : ""}`;
					});
					return {
						output: await present(
							"list_resources",
							[{ type: "text", text: lines.join("\n") || "No MCP resources available." }],
							api,
						),
						details: { count: resources.length, templates: resourceTemplates.length },
					};
				},
			}),
			defineTool({
				name: `${prefix}read_resource`,
				description: `Read an MCP resource URI from ${serverName}.`,
				parameters: Type.Object({ uri: Type.String({ description: "Resource URI to read." }) }),
				replay: "safe",
				...visibility,
				async execute(args, api) {
					const contents = await client.readResource(args.uri, { signal: api.signal });
					const content: McpToolCallResult["content"] = contents.length
						? contents.map((resource) =>
								resource.text !== undefined
									? { type: "text", text: resource.text || "(empty resource)" }
									: { type: "resource", resource },
							)
						: [{ type: "text", text: "(empty resource)" }];
					return {
						output: await present("read_resource", content, api),
						details: { uri: args.uri },
					};
				},
			}),
		);
	}

	let promptToolName: string | undefined;
	if (options.exposePrompts !== false && caps.prompts !== undefined) {
		promptToolName = `${prefix}get_prompt`;
		registrations.push(
			defineTool({
				name: promptToolName,
				description: `Render a named MCP prompt template from ${serverName}.`,
				parameters: Type.Object({
					name: Type.String({ description: "Prompt template name." }),
					arguments: Type.Optional(Type.Record(Type.String(), Type.String())),
				}),
				replay: "safe",
				...visibility,
				async execute(args, api) {
					const rendered = await client.getPrompt(args.name, args.arguments, { signal: api.signal });
					const text = rendered.messages
						.map(
							(m) =>
								`[${m.role}] ${m.content.type === "text" ? m.content.text : JSON.stringify(publicContent(m.content))}`,
						)
						.join("\n\n");
					return {
						output: await present("get_prompt", [{ type: "text", text: text || "(empty prompt)" }], api),
						details: { prompt: args.name },
					};
				},
			}),
		);
	}

	const sections: PromptSection<ToolRegistration>[] = [];
	if (options.includeSection !== false && (client.instructions || discoveredPrompts.length > 0)) {
		const secKey = `mcp_${slug}`;
		sections.push(
			section(secKey, () => {
				const lines: string[] = [`MCP server "${serverName}" connected.`];
				if (client.instructions) lines.push(client.instructions);
				if (discoveredPrompts.length > 0 && promptToolName) {
					lines.push(
						`Available MCP prompts (${promptToolName}): ${discoveredPrompts.map((p) => p.name).join(", ")}`,
					);
				}
				return lines.join("\n");
			}),
		);
	}

	const extension = defineExtension({
		name: extensionName,
		namespace: {
			name: slug,
			description: `Tools provided by MCP server "${serverName}"`,
			...(client.instructions === undefined ? {} : { instructions: client.instructions }),
		},
		tools: registrations,
		...(sections.length > 0 ? { sections } : {}),
	});

	return {
		extension,
		tools: discoveredTools,
		resources: discoveredResources,
		prompts: discoveredPrompts,
	};
}
