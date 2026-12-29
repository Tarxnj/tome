import { isJsonValue, isRecord } from "@tome/kit/json";
import {
	McpError,
	type McpInitializeResult,
	type McpToolDefinition,
	type McpResource,
	type McpResourceTemplate,
	type McpResourceContent,
	type McpPrompt,
	type McpGetPromptResult,
	type McpToolCallResult,
	MCP_STATELESS_VERSION,
	type McpContentItem,
} from "./mcp-messages.ts";

function optionalText(value: unknown) {
	return value === undefined || typeof value === "string";
}

function optionalFlags(value: unknown, ...fields: string[]) {
	return (
		value === undefined ||
		(isRecord(value) && fields.every((field) => value[field] === undefined || typeof value[field] === "boolean"))
	);
}

function named(value: unknown) {
	return isRecord(value) && typeof value.name === "string" && optionalText(value.description);
}

function isServer(value: unknown): value is McpInitializeResult {
	if (
		!isRecord(value) ||
		typeof value.protocolVersion !== "string" ||
		!isRecord(value.serverInfo) ||
		typeof value.serverInfo.name !== "string" ||
		!optionalText(value.serverInfo.version) ||
		!optionalText(value.instructions)
	)
		return false;
	const { capabilities } = value;
	return (
		isRecord(capabilities) &&
		optionalFlags(capabilities.tools, "listChanged") &&
		optionalFlags(capabilities.resources, "listChanged", "subscribe") &&
		optionalFlags(capabilities.prompts, "listChanged") &&
		(capabilities.logging === undefined || isRecord(capabilities.logging)) &&
		(capabilities.extensions === undefined || isRecord(capabilities.extensions))
	);
}

export function readServer(value: unknown) {
	if (!isServer(value)) throw new McpError("Invalid MCP initialize result");
	return value;
}

export function readDiscovery(value: unknown): McpInitializeResult {
	if (
		!isRecord(value) ||
		(value._meta !== undefined && !isRecord(value._meta)) ||
		(value.capabilities !== undefined && !isRecord(value.capabilities))
	)
		throw new McpError("Invalid MCP discovery result");
	const info = isRecord(value._meta) ? value._meta["io.modelcontextprotocol/serverInfo"] : undefined;
	if (
		value.supportedVersions !== undefined &&
		(!Array.isArray(value.supportedVersions) ||
			!value.supportedVersions.every((item: unknown) => typeof item === "string") ||
			!value.supportedVersions.includes(MCP_STATELESS_VERSION))
	)
		throw new McpError("The server offers no compatible stateless MCP version");
	if (!info && (!value.supportedVersions || !value.capabilities))
		throw new McpError("Missing MCP discovery information");
	const result = {
		protocolVersion: MCP_STATELESS_VERSION,
		capabilities: value.capabilities ?? {},
		serverInfo: info ?? { name: "MCP server" },
		...(value.instructions !== undefined && { instructions: value.instructions }),
	};
	if (!isServer(result)) throw new McpError("Invalid MCP discovery result");
	return result;
}

export function isTool(value: unknown): value is McpToolDefinition {
	if (!isRecord(value) || !named(value) || !isRecord(value.inputSchema)) return false;
	if (value.outputSchema !== undefined && !isRecord(value.outputSchema)) return false;
	const flags = value.annotations;
	return (
		flags === undefined ||
		(isRecord(flags) &&
			optionalText(flags.title) &&
			optionalFlags(flags, "readOnlyHint", "destructiveHint", "idempotentHint", "openWorldHint"))
	);
}

export function isResource(value: unknown): value is McpResource {
	return (
		isRecord(value) &&
		named(value) &&
		typeof value.uri === "string" &&
		optionalText(value.mimeType) &&
		(value.size === undefined || Number.isFinite(value.size))
	);
}

export function isResourceTemplate(value: unknown): value is McpResourceTemplate {
	return isRecord(value) && named(value) && typeof value.uriTemplate === "string" && optionalText(value.mimeType);
}

function isContent(value: unknown): value is McpResourceContent {
	return (
		isRecord(value) &&
		typeof value.uri === "string" &&
		optionalText(value.mimeType) &&
		optionalText(value.text) &&
		optionalText(value.blob) &&
		(value.text !== undefined || value.blob !== undefined)
	);
}

export function isPrompt(value: unknown): value is McpPrompt {
	return (
		isRecord(value) &&
		named(value) &&
		(value.arguments === undefined ||
			(Array.isArray(value.arguments) &&
				value.arguments.every((arg: unknown) => named(arg) && optionalFlags(arg, "required"))))
	);
}

function isBlock(value: unknown): value is McpContentItem {
	if (!isRecord(value)) return false;
	switch (value.type) {
		case "text":
			return typeof value.text === "string";
		case "audio":
		case "image":
			return typeof value.data === "string" && typeof value.mimeType === "string";
		case "resource_link":
			return isResource(value);
		case "resource":
			return isContent(value.resource);
		default:
			return false;
	}
}

export function readToolResult(value: unknown): McpToolCallResult {
	if (!isRecord(value)) throw new McpError("Invalid MCP tools/call result");
	const content = value.content === undefined && value.structuredContent !== undefined ? [] : value.content;
	if (
		!Array.isArray(content) ||
		!content.every(isBlock) ||
		(value.resultType !== undefined && value.resultType !== "complete") ||
		(value.isError !== undefined && typeof value.isError !== "boolean") ||
		(value.structuredContent !== undefined && !isJsonValue(value.structuredContent))
	)
		throw new McpError("Invalid MCP tools/call result");
	return {
		content,
		...(value.isError === undefined ? {} : { isError: value.isError }),
		...(value.structuredContent === undefined ? {} : { structuredContent: value.structuredContent }),
	};
}

export function readContents(value: unknown): readonly McpResourceContent[] {
	if (!isRecord(value) || !Array.isArray(value.contents) || !value.contents.every(isContent))
		throw new McpError("Invalid MCP resources/read result");
	return value.contents;
}

export function readPrompt(value: unknown): McpGetPromptResult {
	if (
		!isRecord(value) ||
		(value.description !== undefined && typeof value.description !== "string") ||
		!Array.isArray(value.messages) ||
		!value.messages.every(
			(message: unknown) =>
				isRecord(message) && (message.role === "user" || message.role === "assistant") && isBlock(message.content),
		)
	)
		throw new McpError("Invalid MCP prompts/get result");
	return { ...(value.description === undefined ? {} : { description: value.description }), messages: value.messages };
}
