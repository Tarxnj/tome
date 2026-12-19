import { isRecord, type JsonValue } from "@tome/core/json";

export const MCP_PROTOCOL_VERSION = "2025-03-26";

export type JsonRpcId = string | number;

export type JsonRpcRequest = {
	readonly jsonrpc: "2.0";
	readonly id: JsonRpcId;
	readonly method: string;
	readonly params?: Record<string, unknown>;
};

export type JsonRpcNotification = {
	readonly jsonrpc: "2.0";
	readonly id?: never;
	readonly method: string;
	readonly params?: Record<string, unknown>;
};

export type JsonRpcErrorPayload = {
	readonly code: number;
	readonly message: string;
	readonly data?: unknown;
};

export type JsonRpcResponse = {
	readonly jsonrpc: "2.0";
	readonly id: JsonRpcId;
	readonly method?: never;
	readonly result?: unknown;
	readonly error?: JsonRpcErrorPayload;
};

export type McpTransportMessage = JsonRpcRequest | JsonRpcNotification | JsonRpcResponse;

/** Decode the JSON-RPC envelope. Methods own the shape of the result. */
export function isTransportMessage(value: unknown): value is McpTransportMessage {
	if (!isRecord(value) || value.jsonrpc !== "2.0") return false;
	if ("id" in value && typeof value.id !== "string" && !Number.isFinite(value.id)) return false;
	if ("method" in value) {
		return (
			typeof value.method === "string" &&
			!("result" in value || "error" in value) &&
			(!("params" in value) || isRecord(value.params))
		);
	}
	if (!("id" in value)) return false;
	if ("result" in value) return !("error" in value);
	const error = value.error;
	return isRecord(error) && Number.isInteger(error.code) && typeof error.message === "string";
}

export class McpError extends Error {
	readonly code: number;
	readonly data?: unknown;

	constructor(message: string, code = -32000, data?: unknown) {
		super(message);
		this.name = "McpError";
		this.code = code;
		if (data !== undefined) this.data = data;
	}
}

export type McpServerInfo = {
	readonly name: string;
	readonly version?: string;
};

export type McpServerCapabilities = {
	readonly tools?: { readonly listChanged?: boolean };
	readonly resources?: { readonly subscribe?: boolean; readonly listChanged?: boolean };
	readonly prompts?: { readonly listChanged?: boolean };
	readonly logging?: Record<string, unknown>;
};

export type McpInitializeResult = {
	readonly protocolVersion: string;
	readonly capabilities: McpServerCapabilities;
	readonly serverInfo: McpServerInfo;
	readonly instructions?: string;
};

export type McpToolAnnotations = {
	readonly title?: string;
	readonly readOnlyHint?: boolean;
	readonly destructiveHint?: boolean;
	readonly idempotentHint?: boolean;
	readonly openWorldHint?: boolean;
};

export type McpToolDefinition = {
	readonly name: string;
	readonly description?: string;
	readonly inputSchema: Record<string, unknown>;
	readonly annotations?: McpToolAnnotations;
};

export type McpResourceContent = {
	readonly uri: string;
	readonly mimeType?: string;
	readonly text?: string;
	readonly blob?: string;
};

export type McpContentItem =
	| { readonly type: "text"; readonly text: string }
	| { readonly type: "image"; readonly data: string; readonly mimeType: string }
	| { readonly type: "audio"; readonly data: string; readonly mimeType: string }
	| { readonly type: "resource"; readonly resource: McpResourceContent };

export type McpToolCallResult = {
	readonly content: readonly McpContentItem[];
	readonly isError?: boolean;
	readonly structuredContent?: JsonValue;
};

export type McpResource = {
	readonly uri: string;
	readonly name: string;
	readonly description?: string;
	readonly mimeType?: string;
	readonly size?: number;
};

export type McpPromptArgument = {
	readonly name: string;
	readonly description?: string;
	readonly required?: boolean;
};

export type McpPrompt = {
	readonly name: string;
	readonly description?: string;
	readonly arguments?: readonly McpPromptArgument[];
};

export type McpPromptMessage = {
	readonly role: "user" | "assistant";
	readonly content: McpContentItem;
};

export type McpGetPromptResult = {
	readonly description?: string;
	readonly messages: readonly McpPromptMessage[];
};

export interface McpTransport {
	start(): Promise<void>;
	send(message: McpTransportMessage, options?: { readonly signal?: AbortSignal }): Promise<void>;
	close(): Promise<void>;
	onmessage?: (message: McpTransportMessage) => void;
	onerror?: (error: Error) => void;
	onclose?: () => void;
}
