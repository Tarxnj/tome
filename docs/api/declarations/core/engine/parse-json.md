# packages/core/src/engine/parse-json.ts

[API index](../../../README.md)

Source: [`packages/core/src/engine/parse-json.ts`](../../../../../packages/core/src/engine/parse-json.ts).

## Symbol `JsonObject`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/parse-json.ts#L2).

```ts
export type JsonObject = {
	[key: string]: JsonValue;
};
```

Referenced declarations: [`JsonValue`](parse-json.md#symbol-jsonvalue).

## Symbol `JsonValue`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/parse-json.ts#L3).

```ts
export type JsonValue = null | boolean | number | string | JsonValue[] | JsonObject;
```

Referenced declarations: [`JsonObject`](parse-json.md#symbol-jsonobject).

## Symbol `isRecord`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/parse-json.ts#L6).

```ts
export declare function isRecord(value: unknown): value is Record<string, unknown>;
```

## Symbol `parseJson`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/parse-json.ts#L11).

```ts
export declare function parseJson(text: string): JsonValue;

export declare function parseJson(text: string, expected: "number"): number;

export declare function parseJson(text: string, expected: "string"): string;
```

Referenced declarations: [`JsonValue`](parse-json.md#symbol-jsonvalue).
