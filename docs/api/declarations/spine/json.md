# packages/spine/src/json.ts

[API index](../../README.md)

Source: [`packages/spine/src/json.ts`](../../../../packages/spine/src/json.ts).

## Symbol `CopyJsonOptions`

Kind: type.

[Source declaration](../../../../packages/spine/src/json.ts#L41).

```ts
export type CopyJsonOptions = {
	readonly omitUndefinedProperties?: boolean;
};
```

## Symbol `JsonObject`

Kind: type.

[Source declaration](../../../../packages/spine/src/json.ts#L2).

```ts
export type JsonObject = {
	[key: string]: JsonValue;
};
```

Referenced declarations: [`JsonValue`](json.md#symbol-jsonvalue).

## Symbol `JsonRepresentation`

Kind: type.

[Source declaration](../../../../packages/spine/src/json.ts#L31).

```ts
export type JsonRepresentation<T> = unknown extends T ? JsonValue : T extends null | boolean | number | string ? T : T extends readonly (infer Item)[] ? JsonRepresentation<Item>[] : T extends object ? {
	[Key in keyof T]: JsonRepresentation<T[Key]>;
} : never;
```

Referenced declarations: [`JsonValue`](json.md#symbol-jsonvalue).

## Symbol `JsonValue`

Kind: type.

[Source declaration](../../../../packages/spine/src/json.ts#L3).

```ts
export type JsonValue = null | boolean | number | string | JsonValue[] | JsonObject;
```

Referenced declarations: [`JsonObject`](json.md#symbol-jsonobject).

## Symbol `cloneJson`

Kind: function.

[Source declaration](../../../../packages/spine/src/json.ts#L51).

```ts
export declare function cloneJson<T>(value: T): T;
```

## Symbol `copyJson`

Kind: function.

[Source declaration](../../../../packages/spine/src/json.ts#L44).

```ts
export declare function copyJson(value: unknown, options?: CopyJsonOptions): JsonValue;
```

Referenced declarations: [`CopyJsonOptions`](json.md#symbol-copyjsonoptions), [`JsonValue`](json.md#symbol-jsonvalue).

## Symbol `isJsonValue`

Kind: function.

[Source declaration](../../../../packages/spine/src/json.ts#L55).

```ts
export declare function isJsonValue(value: unknown): value is JsonValue;
```

Referenced declarations: [`JsonValue`](json.md#symbol-jsonvalue).

## Symbol `isRecord`

Kind: function.

[Source declaration](../../../../packages/spine/src/json.ts#L6).

```ts
export declare function isRecord(value: unknown): value is Record<string, unknown>;
```

## Symbol `jsonEqual`

Kind: function.

[Source declaration](../../../../packages/spine/src/json.ts#L59).

```ts
export declare function jsonEqual(left: unknown, right: unknown): boolean;
```

## Symbol `parseJson`

Kind: function.

[Source declaration](../../../../packages/spine/src/json.ts#L11).

```ts
export declare function parseJson(text: string): JsonValue;

export declare function parseJson(text: string, expected: "number"): number;

export declare function parseJson(text: string, expected: "string"): string;
```

Referenced declarations: [`JsonValue`](json.md#symbol-jsonvalue).
