# packages/ai/src/utils/streaming-json.ts

[API index](../../../README.md)

Source: [`packages/ai/src/utils/streaming-json.ts`](../../../../../packages/ai/src/utils/streaming-json.ts).

## Symbol `JsonChange`

Kind: type.

[Source declaration](../../../../../packages/ai/src/utils/streaming-json.ts#L5).

```ts
export type JsonChange = {
	readonly kind: "set";
	readonly path: JsonPath;
	readonly value: JsonValue;
} | {
	readonly kind: "append";
	readonly path: JsonPath;
	readonly text: string;
};
```

Referenced declarations: [`JsonPath`](streaming-json.md#symbol-jsonpath), [`JsonValue`](../json-types.md#symbol-jsonvalue).

## Symbol `JsonPath`

Kind: type.

[Source declaration](../../../../../packages/ai/src/utils/streaming-json.ts#L4).

```ts
export type JsonPath = readonly (string | number)[];
```

## Symbol `StreamingJsonParser`

Kind: class.

[Source declaration](../../../../../packages/ai/src/utils/streaming-json.ts#L50).

```ts
export declare class StreamingJsonParser {
	append(text: string): readonly JsonChange[];
	snapshot(): JsonValue | undefined;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `append` | [Source](../../../../../packages/ai/src/utils/streaming-json.ts#L60) |
| `snapshot` | [Source](../../../../../packages/ai/src/utils/streaming-json.ts#L91) |

Referenced declarations: [`JsonChange`](streaming-json.md#symbol-jsonchange), [`JsonValue`](../json-types.md#symbol-jsonvalue).

## Symbol `ToolCallArgumentsStream`

Kind: class.

[Source declaration](../../../../../packages/ai/src/utils/streaming-json.ts#L274).

```ts
export declare class ToolCallArgumentsStream {
	get text(): string;
	append(delta: string): ToolCall["arguments"];
	replace(text: string): {
		readonly delta: string | undefined;
		readonly arguments: ToolCall["arguments"];
	};
	finish(): Pick<ToolCall, "arguments" | "argumentsError">;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `text` | [Source](../../../../../packages/ai/src/utils/streaming-json.ts#L278) |
| `append` | [Source](../../../../../packages/ai/src/utils/streaming-json.ts#L281) |
| `replace` | [Source](../../../../../packages/ai/src/utils/streaming-json.ts#L286) |
| `finish` | [Source](../../../../../packages/ai/src/utils/streaming-json.ts#L298) |

Referenced declarations: [`ToolCall`](../message-types.md#symbol-toolcall).
