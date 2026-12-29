# packages/mcp/src/interactions.ts

[API index](../../README.md)

Source: [`packages/mcp/src/interactions.ts`](../../../../packages/mcp/src/interactions.ts).

## Symbol `InputMethod`

Kind: type.

[Source declaration](../../../../packages/mcp/src/interactions.ts#L6).

```ts
type InputMethod = "roots/list" | "sampling/createMessage" | "elicitation/create";
```

## Symbol `McpInputHandler`

Kind: type.

[Source declaration](../../../../packages/mcp/src/interactions.ts#L7).

```ts
export type McpInputHandler = (params: Readonly<Record<string, unknown>>, signal: AbortSignal) => Record<string, unknown> | Promise<Record<string, unknown>>;
```

## Symbol `McpInputHandlers`

Kind: type.

[Source declaration](../../../../packages/mcp/src/interactions.ts#L13).

```ts
export type McpInputHandlers = Partial<Readonly<Record<InputMethod, McpInputHandler>>> & {
	readonly custom?: Readonly<Record<string, McpInputHandler | {
		readonly extension: string;
		readonly respond: McpInputHandler;
	}>>;
};
```

Referenced declarations: [`InputMethod`](interactions.md#symbol-inputmethod), [`McpInputHandler`](interactions.md#symbol-mcpinputhandler).

## Symbol `McpInteractionOptions`

Kind: type.

[Source declaration](../../../../packages/mcp/src/interactions.ts#L52).

```ts
export type McpInteractionOptions = McpRequestOptions & {
	/** Handlers by result type, explicitly bound to a negotiated extension. Return the state for the next round. */
	readonly extensionResults?: Readonly<Record<string, {
		readonly extension: string;
		readonly respond: (result: Readonly<Record<string, unknown>>, signal: AbortSignal) => string | Promise<string>;
	}>>;
};
```

Referenced declarations: [`McpRequestOptions`](progress.md#symbol-mcprequestoptions).
