import { isRecord } from "@tome/kit/json";
import { utf8ByteLength } from "@tome/kit/output";
import { McpError, type McpPage, type McpPageOptions } from "./mcp-messages.ts";
import { isTool, isResource, isResourceTemplate, isPrompt } from "./result-validation.ts";

type Catalog<Item> = { method: string; field: string; accepts: (item: unknown) => item is Item };

export const tools = { method: "tools/list", field: "tools", accepts: isTool };
export const resources = { method: "resources/list", field: "resources", accepts: isResource };
export const templates = {
	method: "resources/templates/list",
	field: "resourceTemplates",
	accepts: isResourceTemplate,
};
export const prompts = { method: "prompts/list", field: "prompts", accepts: isPrompt };

type Reader = {
	request(
		method: string,
		params: Record<string, unknown>,
		options?: { readonly signal?: AbortSignal },
	): Promise<unknown>;
};

export async function page<Item>(
	client: Reader,
	{ method, field, accepts }: Catalog<Item>,
	options?: McpPageOptions,
): Promise<McpPage<Item>> {
	const cursor = options?.cursor;
	const value = await client.request(method, cursor === undefined ? {} : { cursor }, options);
	if (isRecord(value)) {
		const items = value[field];
		const nextCursor = value.nextCursor;
		if (Array.isArray(items) && items.every(accepts)) {
			if (nextCursor == null) return { items };
			if (typeof nextCursor === "string") return { items, nextCursor };
		}
	}
	throw new McpError(`Invalid MCP ${method} result`);
}

export async function collect<Item>(
	client: Reader,
	source: Catalog<Item>,
	limit: number,
	session: AbortSignal,
	options?: { readonly signal?: AbortSignal },
): Promise<readonly Item[]> {
	const out: Item[] = [];
	const seen = new Set<string>();
	let bytes = 0;
	let request: McpPageOptions | undefined = options;
	for (;;) {
		const result = await page(client, source, request);
		session.throwIfAborted();
		bytes += utf8ByteLength(JSON.stringify(result));
		if (bytes > limit) throw new McpError(`MCP ${source.method} catalog exceeds ${limit} bytes`);
		for (const item of result.items) out.push(item);
		const cursor = result.nextCursor;
		if (cursor === undefined) return out;
		if (seen.has(cursor)) throw new McpError(`MCP ${source.method} returned a repeated cursor`);
		seen.add(cursor);
		if (seen.size >= 1024) throw new McpError(`MCP ${source.method} returned too many pages`);
		request = { ...options, cursor };
	}
}

export function optionalCatalog(error: unknown): never[] {
	if (error instanceof McpError && error.code === -32601) return [];
	throw error;
}
