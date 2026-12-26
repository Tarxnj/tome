# packages/mcp/src/interactions.ts

[API index](../../README.md)

Source: [`packages/mcp/src/interactions.ts`](../../../../packages/mcp/src/interactions.ts).

## Symbol `InputHandler`

Kind: type.

[Source declaration](../../../../packages/mcp/src/interactions.ts#L7).

```ts
type InputHandler = (params: Readonly<Record<string, unknown>>, signal: AbortSignal) => Record<string, unknown> | Promise<Record<string, unknown>>;
```

## Symbol `InputMethod`

Kind: type.

[Source declaration](../../../../packages/mcp/src/interactions.ts#L6).

```ts
type InputMethod = "roots/list" | "sampling/createMessage" | "elicitation/create";
```

## Symbol `McpInputHandlers`

Kind: type.

[Source declaration](../../../../packages/mcp/src/interactions.ts#L13).

```ts
export type McpInputHandlers = Partial<Readonly<Record<InputMethod, InputHandler>>>;
```

Referenced declarations: [`InputHandler`](interactions.md#symbol-inputhandler), [`InputMethod`](interactions.md#symbol-inputmethod).

## Symbol `McpInteractionOptions`

Kind: type.

[Source declaration](../../../../packages/mcp/src/interactions.ts#L15).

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
