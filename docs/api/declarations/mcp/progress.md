# packages/mcp/src/progress.ts

[API index](../../README.md)

Source: [`packages/mcp/src/progress.ts`](../../../../packages/mcp/src/progress.ts).

## Symbol `McpProgress`

Kind: type.

[Source declaration](../../../../packages/mcp/src/progress.ts#L4).

```ts
export type McpProgress = {
	readonly progress: number;
	readonly total?: number;
	readonly message?: string;
};
```

## Symbol `McpRequestOptions`

Kind: type.

[Source declaration](../../../../packages/mcp/src/progress.ts#L10).

```ts
export type McpRequestOptions = {
	readonly signal?: AbortSignal;
	/** Hard limit across the exchange, including local input handlers. Zero disables it. */
	readonly timeoutMs?: number;
	/** Optional limit between advances in a server request. Each round gets its own idle clock. */
	readonly idleTimeoutMs?: number;
	readonly onProgress?: (event: McpProgress) => void;
};
```

Referenced declarations: [`McpProgress`](progress.md#symbol-mcpprogress).

## Symbol `mcpProgressWriter`

Kind: function.

[Source declaration](../../../../packages/mcp/src/progress.ts#L63).

```ts
export declare function mcpProgressWriter(write: (line: string) => void): ({ progress, total, message }: McpProgress) => void;
```

Referenced declarations: [`McpProgress`](progress.md#symbol-mcpprogress).
