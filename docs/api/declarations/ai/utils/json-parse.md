# packages/ai/src/utils/json-parse.ts

[API index](../../../README.md)

Source: [`packages/ai/src/utils/json-parse.ts`](../../../../../packages/ai/src/utils/json-parse.ts).

## Symbol `parseJsonWithRepair`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/json-parse.ts#L33).

```ts
export declare function parseJsonWithRepair<T>(json: string): T;
```

## Symbol `parseStreamingJson`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/json-parse.ts#L56).

```ts
export declare function parseStreamingJson<T = Record<string, unknown>>(json: string | undefined): T;
```

## Symbol `parseToolCallArguments`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/json-parse.ts#L42).

```ts
export declare function parseToolCallArguments(json: string | undefined): Pick<ToolCall, "arguments" | "argumentsError">;
```

Referenced declarations: [`ToolCall`](../message-types.md#symbol-toolcall).

## Symbol `repairJson`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/json-parse.ts#L4).

```ts
export declare function repairJson(json: string): string;
```
