# packages/core/src/json.ts

[API index](../../README.md)

Source: [`packages/core/src/json.ts`](../../../../packages/core/src/json.ts).

## Symbol `CopyJsonOptions`

Kind: type.

[Source declaration](../../../../packages/core/src/json.ts#L14).

```ts
export type CopyJsonOptions = {
	readonly omitUndefinedProperties?: boolean;
};
```

## Symbol `JsonRepresentation`

Kind: type.

[Source declaration](../../../../packages/core/src/json.ts#L4).

```ts
export type JsonRepresentation<T> = unknown extends T ? JsonValue : T extends null | boolean | number | string ? T : T extends readonly (infer Item)[] ? JsonRepresentation<Item>[] : T extends object ? {
	[Key in keyof T]: JsonRepresentation<T[Key]>;
} : never;
```

Referenced declarations: [`JsonValue`](engine/parse-json.md#symbol-jsonvalue).

## Symbol `copyJson`

Kind: function.

[Source declaration](../../../../packages/core/src/json.ts#L17).

```ts
export declare function copyJson(value: unknown, options?: CopyJsonOptions): JsonValue;
```

Referenced declarations: [`CopyJsonOptions`](json.md#symbol-copyjsonoptions), [`JsonValue`](engine/parse-json.md#symbol-jsonvalue).

## Symbol `isJsonValue`

Kind: function.

[Source declaration](../../../../packages/core/src/json.ts#L21).

```ts
export declare function isJsonValue(value: unknown): value is JsonValue;
```

Referenced declarations: [`JsonValue`](engine/parse-json.md#symbol-jsonvalue).

## Symbol `jsonEqual`

Kind: function.

[Source declaration](../../../../packages/core/src/json.ts#L25).

```ts
export declare function jsonEqual(left: unknown, right: unknown): boolean;
```
