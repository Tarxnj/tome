import { boundedMcpName, mcpToolBindings } from "./tool-bindings.ts";
import {
	defineExtension,
	defineTool,
	section,
	type Extension,
	type PromptSection,
	type ToolRegistration,
} from "@tome/agent";
import { Type, type ImageContent, type TextContent } from "@tome/ai";
import type { McpClient } from "./client.ts";
import {
	McpError,
	type McpContentItem,
	type McpPrompt,
	type McpResource,
	type McpToolDefinition,
} from "./mcp-messages.ts";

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
	readonly includeTools?: readonly string[];
	readonly excludeTools?: readonly string[];
	/** Expose `list_resources` / `read_resource` tools when server advertises resources capability (default true). */
	readonly exposeResources?: boolean;
	/** Expose `get_prompt` tool when server advertises prompts capability (default true). */
	readonly exposePrompts?: boolean;
	/** Include a prompt section when server instructions or prompts are present (default true). */
	readonly includeSection?: boolean;
};

function sanitizeSlug(raw: string): string {
	return (
		raw
			.toLowerCase()
			.replace(/[^a-z0-9_-]+/g, "_")
			.replace(/^_+|_+$/g, "") || "server"
	);
}

function mapMcpContent(items: readonly McpContentItem[]): Array<TextContent | ImageContent> {
	const out: Array<TextContent | ImageContent> = [];
	for (const item of items) {
		if (item.type === "text") {
			out.push({ type: "text", text: item.text });
		} else if (item.type === "image") {
			out.push({ type: "image", data: item.data, mimeType: item.mimeType });
		} else if (item.type === "resource") {
			const res = item.resource;
			const label = res.uri ? `[resource ${res.uri}]` : "[resource]";
			out.push({
				type: "text",
				text: typeof res.text === "string" ? `${label}\n${res.text}` : `${label} (${res.mimeType ?? "binary"})`,
			});
		} else {
			out.push({ type: "text", text: JSON.stringify(item) });
		}
	}
	if (out.length === 0) out.push({ type: "text", text: "(no output)" });
	return out;
}

function toToolArgs(value: unknown): Record<string, unknown> {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
	const out: Record<string, unknown> = {};
	for (const [k, v] of Object.entries(value)) {
		out[k] = v;
	}
	return out;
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

	const allowMethodNotFound = <V>(err: unknown, fallback: V): V => {
		if (err instanceof McpError && err.code === -32601) return fallback;
		throw err;
	};

	const caps = client.capabilities ?? {};
	const discoveredTools =
		caps.tools !== undefined || Object.keys(caps).length === 0
			? await client.listTools().catch((err) => allowMethodNotFound(err, [] as readonly McpToolDefinition[]))
			: [];
	const discoveredResources =
		options.exposeResources !== false && caps.resources !== undefined
			? await client.listResources().catch((err) => allowMethodNotFound(err, [] as readonly McpResource[]))
			: [];
	const discoveredPrompts =
		options.exposePrompts !== false && caps.prompts !== undefined
			? await client.listPrompts().catch((err) => allowMethodNotFound(err, [] as readonly McpPrompt[]))
			: [];

	const visibility = {
		...(options.deferred ? { deferred: true as const } : {}),
		...(options.callers ? { callers: options.callers } : {}),
	};
	const registrations: ToolRegistration[] = [];
	for (const { tool: remoteTool, ...binding } of await mcpToolBindings(prefix, discoveredTools, options.replay)) {
		if (includeSet && !includeSet.has(remoteTool.name)) continue;
		if (excludeSet?.has(remoteTool.name)) continue;
		registrations.push(
			defineTool({
				...binding,
				description: remoteTool.description || `Call MCP tool "${remoteTool.name}" on ${serverName}`,
				...visibility,
				async execute(args, api) {
					const result = await client.callTool(remoteTool.name, toToolArgs(args), {
						signal: api.signal,
					});
					return {
						output: mapMcpContent(result.content),
						...(result.isError === undefined ? {} : { isError: result.isError }),
						...(result.structuredContent === undefined ? {} : { structuredOutput: result.structuredContent }),
						details: { server: serverName, mcpTool: remoteTool.name },
					};
				},
			}),
		);
	}

	if (options.exposeResources !== false && caps.resources !== undefined) {
		registrations.push(
			defineTool({
				name: `${prefix}list_resources`,
				description: `List readable MCP resources exposed by ${serverName}.`,
				parameters: Type.Object({}),
				replay: "safe",
				...visibility,
				async execute(_args, api) {
					const resources = await client.listResources({ signal: api.signal });
					const text =
						resources.length === 0
							? "No MCP resources available."
							: resources
									.map((r) => `- ${r.uri} (${r.name})${r.description ? `: ${r.description}` : ""}`)
									.join("\n");
					return { output: [{ type: "text", text }], details: { count: resources.length } };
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
					const text = contents
						.map((c) => c.text ?? `[binary resource ${c.uri} (${c.mimeType ?? "application/octet-stream"})]`)
						.join("\n\n");
					return {
						output: [{ type: "text", text: text || "(empty resource)" }],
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
						.map((m) => `[${m.role}] ${m.content.type === "text" ? m.content.text : JSON.stringify(m.content)}`)
						.join("\n\n");
					return {
						output: [{ type: "text", text: text || "(empty prompt)" }],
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
