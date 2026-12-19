# packages/mcp/src/mcp-messages.ts

[API index](../../README.md)

Source: [`packages/mcp/src/mcp-messages.ts`](../../../../packages/mcp/src/mcp-messages.ts).

## Symbol `JsonRpcErrorPayload`

Kind: type.

[Source declaration](../../../../packages/mcp/src/mcp-messages.ts#L21).

```ts
export type JsonRpcErrorPayload = {
	readonly code: number;
	readonly message: string;
	readonly data?: unknown;
};
```

## Symbol `JsonRpcId`

Kind: type.

[Source declaration](../../../../packages/mcp/src/mcp-messages.ts#L5).

```ts
export type JsonRpcId = string | number;
```

## Symbol `JsonRpcNotification`

Kind: type.

[Source declaration](../../../../packages/mcp/src/mcp-messages.ts#L14).

```ts
export type JsonRpcNotification = {
	readonly jsonrpc: "2.0";
	readonly id?: never;
	readonly method: string;
	readonly params?: Record<string, unknown>;
};
```

## Symbol `JsonRpcRequest`

Kind: type.

[Source declaration](../../../../packages/mcp/src/mcp-messages.ts#L7).

```ts
export type JsonRpcRequest = {
	readonly jsonrpc: "2.0";
	readonly id: JsonRpcId;
	readonly method: string;
	readonly params?: Record<string, unknown>;
};
```

Referenced declarations: [`JsonRpcId`](mcp-messages.md#symbol-jsonrpcid).

## Symbol `JsonRpcResponse`

Kind: type.

[Source declaration](../../../../packages/mcp/src/mcp-messages.ts#L27).

```ts
export type JsonRpcResponse = {
	readonly jsonrpc: "2.0";
	readonly id: JsonRpcId;
	readonly method?: never;
	readonly result?: unknown;
	readonly error?: JsonRpcErrorPayload;
};
```

Referenced declarations: [`JsonRpcErrorPayload`](mcp-messages.md#symbol-jsonrpcerrorpayload), [`JsonRpcId`](mcp-messages.md#symbol-jsonrpcid).

## Symbol `MCP_PROTOCOL_VERSION`

Kind: value.

[Source declaration](../../../../packages/mcp/src/mcp-messages.ts#L3).

```ts
declare const MCP_PROTOCOL_VERSION = "2025-03-26";
```

## Symbol `McpContentItem`

Kind: type.

[Source declaration](../../../../packages/mcp/src/mcp-messages.ts#L107).

```ts
export type McpContentItem = {
	readonly type: "text";
	readonly text: string;
} | {
	readonly type: "image";
	readonly data: string;
	readonly mimeType: string;
} | {
	readonly type: "audio";
	readonly data: string;
	readonly mimeType: string;
} | {
	readonly type: "resource";
	readonly resource: McpResourceContent;
};
```

Referenced declarations: [`McpResourceContent`](mcp-messages.md#symbol-mcpresourcecontent).

## Symbol `McpError`

Kind: class.

[Source declaration](../../../../packages/mcp/src/mcp-messages.ts#L54).

```ts
export declare class McpError extends Error {
	readonly code: number;
	readonly data?: unknown;
	constructor(message: string, code?: number, data?: unknown);
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `code` | [Source](../../../../packages/mcp/src/mcp-messages.ts#L55) |
| `data` | [Source](../../../../packages/mcp/src/mcp-messages.ts#L56) |
| `constructor` | [Source](../../../../packages/mcp/src/mcp-messages.ts#L58) |

## Symbol `McpGetPromptResult`

Kind: type.

[Source declaration](../../../../packages/mcp/src/mcp-messages.ts#L144).

```ts
export type McpGetPromptResult = {
	readonly description?: string;
	readonly messages: readonly McpPromptMessage[];
};
```

Referenced declarations: [`McpPromptMessage`](mcp-messages.md#symbol-mcppromptmessage).

## Symbol `McpInitializeResult`

Kind: type.

[Source declaration](../../../../packages/mcp/src/mcp-messages.ts#L78).

```ts
export type McpInitializeResult = {
	readonly protocolVersion: string;
	readonly capabilities: McpServerCapabilities;
	readonly serverInfo: McpServerInfo;
	readonly instructions?: string;
};
```

Referenced declarations: [`McpServerCapabilities`](mcp-messages.md#symbol-mcpservercapabilities), [`McpServerInfo`](mcp-messages.md#symbol-mcpserverinfo).

## Symbol `McpPrompt`

Kind: type.

[Source declaration](../../../../packages/mcp/src/mcp-messages.ts#L133).

```ts
export type McpPrompt = {
	readonly name: string;
	readonly description?: string;
	readonly arguments?: readonly McpPromptArgument[];
};
```

Referenced declarations: [`McpPromptArgument`](mcp-messages.md#symbol-mcppromptargument).

## Symbol `McpPromptArgument`

Kind: type.

[Source declaration](../../../../packages/mcp/src/mcp-messages.ts#L127).

```ts
export type McpPromptArgument = {
	readonly name: string;
	readonly description?: string;
	readonly required?: boolean;
};
```

## Symbol `McpPromptMessage`

Kind: type.

[Source declaration](../../../../packages/mcp/src/mcp-messages.ts#L139).

```ts
export type McpPromptMessage = {
	readonly role: "user" | "assistant";
	readonly content: McpContentItem;
};
```

Referenced declarations: [`McpContentItem`](mcp-messages.md#symbol-mcpcontentitem).

## Symbol `McpResource`

Kind: type.

[Source declaration](../../../../packages/mcp/src/mcp-messages.ts#L119).

```ts
export type McpResource = {
	readonly uri: string;
	readonly name: string;
	readonly description?: string;
	readonly mimeType?: string;
	readonly size?: number;
};
```

## Symbol `McpResourceContent`

Kind: type.

[Source declaration](../../../../packages/mcp/src/mcp-messages.ts#L100).

```ts
export type McpResourceContent = {
	readonly uri: string;
	readonly mimeType?: string;
	readonly text?: string;
	readonly blob?: string;
};
```

## Symbol `McpServerCapabilities`

Kind: type.

[Source declaration](../../../../packages/mcp/src/mcp-messages.ts#L71).

```ts
export type McpServerCapabilities = {
	readonly tools?: {
		readonly listChanged?: boolean;
	};
	readonly resources?: {
		readonly subscribe?: boolean;
		readonly listChanged?: boolean;
	};
	readonly prompts?: {
		readonly listChanged?: boolean;
	};
	readonly logging?: Record<string, unknown>;
};
```

## Symbol `McpServerInfo`

Kind: type.

[Source declaration](../../../../packages/mcp/src/mcp-messages.ts#L66).

```ts
export type McpServerInfo = {
	readonly name: string;
	readonly version?: string;
};
```

## Symbol `McpToolAnnotations`

Kind: type.

[Source declaration](../../../../packages/mcp/src/mcp-messages.ts#L85).

```ts
export type McpToolAnnotations = {
	readonly title?: string;
	readonly readOnlyHint?: boolean;
	readonly destructiveHint?: boolean;
	readonly idempotentHint?: boolean;
	readonly openWorldHint?: boolean;
};
```

## Symbol `McpToolCallResult`

Kind: type.

[Source declaration](../../../../packages/mcp/src/mcp-messages.ts#L113).

```ts
export type McpToolCallResult = {
	readonly content: readonly McpContentItem[];
	readonly isError?: boolean;
	readonly structuredContent?: JsonValue;
};
```

Referenced declarations: [`JsonValue`](../core/engine/parse-json.md#symbol-jsonvalue), [`McpContentItem`](mcp-messages.md#symbol-mcpcontentitem).

## Symbol `McpToolDefinition`

Kind: type.

[Source declaration](../../../../packages/mcp/src/mcp-messages.ts#L93).

```ts
export type McpToolDefinition = {
	readonly name: string;
	readonly description?: string;
	readonly inputSchema: Record<string, unknown>;
	readonly annotations?: McpToolAnnotations;
};
```

Referenced declarations: [`McpToolAnnotations`](mcp-messages.md#symbol-mcptoolannotations).

## Symbol `McpTransport`

Kind: interface.

[Source declaration](../../../../packages/mcp/src/mcp-messages.ts#L149).

```ts
export interface McpTransport {
	start(): Promise<void>;
	send(message: McpTransportMessage, options?: {
		readonly signal?: AbortSignal;
	}): Promise<void>;
	close(): Promise<void>;
	onmessage?: (message: McpTransportMessage) => void;
	onerror?: (error: Error) => void;
	onclose?: () => void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `start` | [Source](../../../../packages/mcp/src/mcp-messages.ts#L150) |
| `send` | [Source](../../../../packages/mcp/src/mcp-messages.ts#L151) |
| `close` | [Source](../../../../packages/mcp/src/mcp-messages.ts#L152) |
| `onmessage` | [Source](../../../../packages/mcp/src/mcp-messages.ts#L153) |
| `onerror` | [Source](../../../../packages/mcp/src/mcp-messages.ts#L154) |
| `onclose` | [Source](../../../../packages/mcp/src/mcp-messages.ts#L155) |

Referenced declarations: [`McpTransportMessage`](mcp-messages.md#symbol-mcptransportmessage).

## Symbol `McpTransportMessage`

Kind: type.

[Source declaration](../../../../packages/mcp/src/mcp-messages.ts#L35).

```ts
export type McpTransportMessage = JsonRpcRequest | JsonRpcNotification | JsonRpcResponse;
```

Referenced declarations: [`JsonRpcNotification`](mcp-messages.md#symbol-jsonrpcnotification), [`JsonRpcRequest`](mcp-messages.md#symbol-jsonrpcrequest), [`JsonRpcResponse`](mcp-messages.md#symbol-jsonrpcresponse).

## Symbol `isTransportMessage`

Kind: function.

[Source declaration](../../../../packages/mcp/src/mcp-messages.ts#L38).

```ts
export declare function isTransportMessage(value: unknown): value is McpTransportMessage;
```

Referenced declarations: [`McpTransportMessage`](mcp-messages.md#symbol-mcptransportmessage).
