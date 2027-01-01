import { boundOutput, countLines, DEFAULT_MAX_BYTES, DEFAULT_MAX_LINES, utf8ByteLength } from "@tome/kit/output";
import { raceWithAbort } from "@tome/kit/platform";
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
			if (res.text === undefined && res.blob && res.mimeType && /^image\/(png|jpeg|webp|gif)$/i.test(res.mimeType)) {
				out.push({ type: "image", data: res.blob, mimeType: res.mimeType });
				continue;
			}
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

export type McpOutputFile = { readonly callId?: string } & (
	| { readonly kind: "text"; readonly text: string }
	| {
			readonly kind: "binary";
			readonly index: number;
			readonly uri: string;
			readonly bytes: Uint8Array;
			readonly mimeType: string;
	  }
);

export interface McpOutputOptions {
	/** Name shown beside resource links when a reader is registered. */
	readonly readResourceTool?: string;
	/** Total UTF-8 budget for model-facing text. Defaults to the agent's tool budget. */
	readonly maxTextBytes?: number;
	/** Return a readable reference, or decline. The host chooses the destination and enforces access. */
	readonly save?: (file: McpOutputFile, signal?: AbortSignal) => Promise<string | undefined>;
}

const textMedia = /^(?:text\/|application\/(?:(?:[^;]+\+)?(?:json|xml)|javascript|yaml)\s*(?:;|$))/i;
const utf8 = new TextDecoder("utf-8", { fatal: true });
const saveFailure = "\nCould not save attachment.";

function decodeResource(encoded: string, asText: boolean) {
	let bytes: Uint8Array | undefined;
	try {
		const raw = atob(encoded);
		bytes = new Uint8Array(raw.length);
		for (let index = 0; index < raw.length; index++) bytes[index] = raw.charCodeAt(index);
		return asText ? utf8.decode(bytes) : bytes;
	} catch {
		// Retain the original bytes if the sender labeled binary data as text.
		return bytes;
	}
}

function excerpt(text: string, maxBytes: number, note: string) {
	const separator = "\n…\n";
	let middle = note ? `\n…${note}\n` : separator;
	if (utf8ByteLength(middle) > maxBytes / 2 || countLines(middle) > 3) middle = separator;
	const room = maxBytes - utf8ByteLength(middle);
	if (room < 0) return maxBytes >= 3 ? "…" : ".".repeat(maxBytes);
	const lines = Math.floor((DEFAULT_MAX_LINES - 4) / 2);
	const head = boundOutput(text, { maxBytes: Math.ceil(room / 2), maxLines: lines, retain: "head" });
	const tail = boundOutput(text, { maxBytes: Math.floor(room / 2), maxLines: lines, retain: "tail" });
	return head.text + middle + tail.text;
}

/** Project a tool reply for the model. Nested callers still receive the original structured value. */
export function createMcpOutput({ maxTextBytes = DEFAULT_MAX_BYTES, readResourceTool, save }: McpOutputOptions = {}) {
	if (!Number.isSafeInteger(maxTextBytes) || maxTextBytes < 1)
		throw new RangeError("Expected a positive integer for maxTextBytes");
	return async (
		tool: McpToolDefinition,
		result: McpToolCallResult,
		call?: { readonly signal?: AbortSignal; readonly callId?: string },
	) => {
		const signal = call?.signal;
		signal?.throwIfAborted();
		const delivered = mcpToolOutput(tool, result);
		const { output } = delivered;
		async function store(file: McpOutputFile) {
			if (!save) return "";
			try {
				const location = await raceWithAbort(
					save({ ...file, ...(call?.callId !== undefined && { callId: call.callId }) }, signal),
					signal,
				);
				signal?.throwIfAborted();
				return location ? `\nSaved: ${location}` : "";
			} catch {
				signal?.throwIfAborted();
				return saveFailure;
			}
		}
		for (const [index, item] of result.content.entries()) {
			const display = output[index];
			if (display?.type !== "text") continue;
			if (item.type === "resource_link") {
				const info = [item.mimeType, item.size !== undefined && `${item.size} bytes`].filter(Boolean).join(", ");
				const details = info ? ` (${info})` : "";
				const description = item.description ? ` — ${item.description}` : "";
				const reader = readResourceTool ? `\nRead with ${readResourceTool}.` : "";
				output[index] = { type: "text", text: display.text + details + description + reader };
				continue;
			}
			if (item.type !== "resource") continue;
			const { uri, blob, mimeType, text } = item.resource;
			if (blob === undefined || text !== undefined) continue;
			const asText = mimeType !== undefined && textMedia.test(mimeType);
			if (!asText && !save) continue;
			const data = decodeResource(blob, asText);
			if (typeof data === "string") {
				output[index] = { type: "text", text: `[resource ${uri}]\n${data}` };
				continue;
			}
			if (!save) continue;
			const note =
				data === undefined
					? saveFailure
					: await store({
							kind: "binary",
							index,
							uri,
							mimeType: mimeType ?? "application/octet-stream",
							bytes: data,
						});
			if (note) output[index] = { type: "text", text: display.text + note };
		}
		const text = output
			.filter((item) => item.type === "text")
			.map((item) => item.text)
			.join("\n");
		if (utf8ByteLength(text) <= maxTextBytes && countLines(text) <= DEFAULT_MAX_LINES) return delivered;
		const note = await store({ kind: "text", text });
		const part: TextContent = { type: "text", text: excerpt(text, maxTextBytes, note) };
		return { ...delivered, output: [part, ...output.filter((item) => item.type === "image")] };
	};
}
