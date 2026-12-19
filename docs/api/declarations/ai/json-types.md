# packages/ai/src/json-types.ts

[API index](../../README.md)

Source: [`packages/ai/src/json-types.ts`](../../../../packages/ai/src/json-types.ts).

## Symbol `ExactJson`

Kind: type.

[Source declaration](../../../../packages/ai/src/json-types.ts#L15).

```ts
type ExactJson<T> = [T] extends [JsonValue] ? ([JsonValue] extends [T] ? true : false) : false;
```

Referenced declarations: [`JsonValue`](json-types.md#symbol-jsonvalue).

## Symbol `InvalidKeys`

Kind: type.

[Source declaration](../../../../packages/ai/src/json-types.ts#L12).

```ts
type InvalidKeys<T extends object> = {
	[K in keyof T]-?: K extends string | number ? (JsonProperty<T[K]> extends true ? never : K) : K;
}[keyof T];
```

Referenced declarations: [`JsonProperty`](json-types.md#symbol-jsonproperty).

## Symbol `IsAny`

Kind: type.

[Source declaration](../../../../packages/ai/src/json-types.ts#L3).

```ts
type IsAny<T> = 0 extends 1 & T ? true : false;
```

## Symbol `JsonCompatible`

Kind: type.

[Source declaration](../../../../packages/ai/src/json-types.ts#L16).

```ts
export type JsonCompatible<T> = IsAny<T> extends true ? false : unknown extends T ? false : ExactJson<T> extends true ? true : T extends null | boolean | number | string ? true : T extends undefined ? false : T extends readonly (infer E)[] ? JsonCompatible<E> : T extends (...args: never[]) => unknown ? false : T extends object ? [InvalidKeys<T>] extends [never] ? true : false : false;
```

Referenced declarations: [`ExactJson`](json-types.md#symbol-exactjson), [`InvalidKeys`](json-types.md#symbol-invalidkeys), [`IsAny`](json-types.md#symbol-isany).

## Symbol `JsonObject`

Kind: type.

[Source declaration](../../../../packages/ai/src/json-types.ts#L2).

```ts
export type JsonObject = {
	[key: string]: JsonValue;
};
```

Referenced declarations: [`JsonValue`](json-types.md#symbol-jsonvalue).

## Symbol `JsonProperty`

Kind: type.

[Source declaration](../../../../packages/ai/src/json-types.ts#L4).

```ts
type JsonProperty<T> = IsAny<T> extends true ? false : unknown extends T ? false : [Exclude<T, undefined>] extends [never] ? true : JsonCompatible<Exclude<T, undefined>>;
```

Referenced declarations: [`IsAny`](json-types.md#symbol-isany), [`JsonCompatible`](json-types.md#symbol-jsoncompatible).

## Symbol `JsonRepresentation`

Kind: type.

[Source declaration](../../../../packages/ai/src/json-types.ts#L36).

```ts
export type JsonRepresentation<T> = IsAny<T> extends true ? JsonValue : unknown extends T ? JsonValue : [T] extends [JsonValue] ? T : T extends object ? {
	[K in keyof T]: JsonRepresentation<Exclude<T[K], undefined>>;
} : never;
```

Referenced declarations: [`IsAny`](json-types.md#symbol-isany), [`JsonValue`](json-types.md#symbol-jsonvalue).

## Symbol `JsonValue`

Kind: type.

[Source declaration](../../../../packages/ai/src/json-types.ts#L1).

```ts
export type JsonValue = null | boolean | number | string | readonly JsonValue[] | JsonObject;
```

Referenced declarations: [`JsonObject`](json-types.md#symbol-jsonobject).
