import { isRecord } from "@tome/spine/json";
import { McpError, type McpToolDefinition, type JsonRpcRequest, MCP_STATELESS_VERSION } from "./mcp-messages.ts";

type ParameterHeader = {
	name: string;
	kind: "integer" | "boolean" | "string";
	path: string[];
};

function parameterHeaders(schema: Record<string, unknown>) {
	const used = new Set<string>();
	const fields: ParameterHeader[] = [];
	function visit(node: unknown, path?: string[]) {
		if (!node || typeof node !== "object") return;
		if (isRecord(node) && Object.hasOwn(node, "x-mcp-header")) {
			const label = node["x-mcp-header"];
			if (
				!path?.length ||
				typeof label !== "string" ||
				!/^[a-z0-9!#$%&'*+.^_|~\x60-]+$/i.test(label) ||
				used.has(label.toLowerCase()) ||
				(node.type !== "integer" && node.type !== "string" && node.type !== "boolean")
			)
				throw new McpError("Invalid, unreachable or repeated x-mcp-header");
			used.add(label.toLowerCase());
			fields.push({ name: `mcp-param-${label.toLowerCase()}`, kind: node.type, path });
		}
		for (const [key, child] of Object.entries(node)) {
			if (key === "properties" && isRecord(child)) {
				for (const [name, field] of Object.entries(child)) visit(field, path && [...path, name]);
			} else visit(child);
		}
	}
	visit(schema, []);
	return fields;
}

function encode(text: string) {
	if (/^[\t\x20-\x7e]*$/.test(text) && text.trim() === text && !(text.startsWith("=?base64?") && text.endsWith("?=")))
		return text;
	let bytes = "";
	for (const byte of new TextEncoder().encode(text)) bytes += String.fromCharCode(byte);
	return `=?base64?${btoa(bytes)}?=`;
}

export class RequestHeaders {
	#tools = new Map<string, ParameterHeader[]>();

	bind(tools: readonly McpToolDefinition[], report: (error: Error) => void) {
		const next = new Map<string, ParameterHeader[]>();
		const accepted = tools.filter((tool) => {
			try {
				next.set(tool.name, parameterHeaders(tool.inputSchema));
				return true;
			} catch {
				report(new McpError(`Excluded tool ${tool.name} with invalid x-mcp-header annotations`));
				return false;
			}
		});
		this.#tools = next;
		return accepted;
	}

	forRequest({ method, params }: JsonRpcRequest) {
		const headers: Record<string, string> = {
			"mcp-method": encode(method),
			"mcp-protocol-version": MCP_STATELESS_VERSION,
		};
		const name =
			method === "tools/call" || method === "prompts/get"
				? params?.name
				: method === "resources/read"
					? params?.uri
					: undefined;
		if (typeof name !== "string") return headers;
		headers["mcp-name"] = encode(name);
		if (method !== "tools/call") return headers;
		for (const field of this.#tools.get(name) ?? []) {
			let value = params?.arguments;
			for (const key of field.path) value = isRecord(value) && Object.hasOwn(value, key) ? value[key] : undefined;
			if (value === undefined) continue;
			if (field.kind === "integer" ? !Number.isSafeInteger(value) : typeof value !== field.kind)
				throw new McpError(`Expected ${field.kind} for ${field.name}`);
			headers[field.name] = encode(String(value));
		}
		return headers;
	}
}
