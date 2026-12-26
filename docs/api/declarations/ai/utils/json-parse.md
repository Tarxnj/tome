# packages/ai/src/utils/json-parse.ts

[API index](../../../README.md)

Source: [`packages/ai/src/utils/json-parse.ts`](../../../../../packages/ai/src/utils/json-parse.ts).

## Symbol `parseJsonWithRepair`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/json-parse.ts#L43).

```ts
export declare function parseJsonWithRepair<T = unknown>(json: string): T;
```

## Symbol `parseStreamingJson`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/json-parse.ts#L71).

```ts
export declare function parseStreamingJson<T = unknown>(json: string | undefined): T;
```

## Symbol `parseToolCallArguments`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/json-parse.ts#L46).

```ts
export declare function parseToolCallArguments(json: string | undefined): Pick<ToolCall, "arguments" | "argumentsError">;
```

Referenced declarations: [`ToolCall`](../message-types.md#symbol-toolcall).

## Symbol `repairJson`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/json-parse.ts#L5).

```ts
export declare function repairJson(json: string): string;
```
