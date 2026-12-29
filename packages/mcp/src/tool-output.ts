import type { ImageContent, TextContent } from "@tome/ai/types";
import type { McpContentItem, McpToolCallResult, McpToolDefinition } from "./mcp-messages.ts";

function publicFields<T extends object>(value: T) {
	const fields = { ...value };
	Reflect.deleteProperty(fields, "_meta");
	return fields;
}

export function publicContent(item: McpContentItem) {
	const block = publicFields(item);
	return block.type === "resource" ? { ...block, resource: publicFields(block.resource) } : block;
}

/** Render media and pass typed data to nested callers under a declared schema. */
export function mcpToolOutput(tool: McpToolDefinition, result: McpToolCallResult) {
	const out: Array<TextContent | ImageContent> = [];
	for (const item of result.content) {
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
		} else if (item.type === "resource_link") {
			out.push({ type: "text", text: `[${item.name}] ${item.uri}` });
		} else {
			out.push({ type: "text", text: `[audio ${item.mimeType}]` });
		}
	}
	if (!out.length) out.push({ type: "text", text: JSON.stringify(result.structuredContent) ?? "(no output)" });
	return {
		output: out,
		isError: result.isError ?? false,
		...(tool.outputSchema &&
			result.structuredContent !== undefined && { structuredOutput: result.structuredContent }),
	};
}
